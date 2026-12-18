/**
 * Gemini client + JSON-call helper.
 *
 * - Every call asks for JSON only, validates with zod, and retries once with the
 *   validation error if the model's output doesn't fit.
 * - 429 / 5xx / timeouts are retried with backoff (max 3 retries). On the free tier
 *   the primary Flash model can be slow or rate-limited, so retries fall back to a
 *   lighter model (separate quota, much faster).
 * - Token usage from every response is accumulated into a Usage object so the caller
 *   can attach it to the agent log line and the project totals.
 */
import "server-only";
import { GoogleGenAI, ThinkingLevel, type GenerateContentConfig, type GenerateContentResponse } from "@google/genai";
import { z } from "zod";

/**
 * Two tiers (free-tier latency makes this matter: full Flash ≈ 70–85 s/call, Flash-Lite ≈ 2–15 s):
 *  - "quality": writing, reviewing and rewriting outlines → newest Flash
 *  - "fast":    exploring, research and planning decisions → Flash-Lite
 * Each tier falls back through GEMINI_FALLBACK_MODELS on timeouts, 429s and 503s.
 */
export const QUALITY_MODEL = process.env.GEMINI_MODEL || "gemini-3.8-flash";
export const FAST_MODEL = process.env.GEMINI_FAST_MODEL || "gemini-3.5-flash-lite";
export const FALLBACK_MODELS = (process.env.GEMINI_FALLBACK_MODELS ?? "gemini-3.5-flash-lite,gemini-3.1-flash-lite")
  .split(",")
  .map((m) => m.trim())
  .filter(Boolean);
/** Model used for Google Search grounding. Empty = grounding disabled (free tier). */
export const SEARCH_MODEL = process.env.GEMINI_SEARCH_MODEL || "";

export type Tier = "quality" | "fast";

export function modelChain(tier: Tier): string[] {
  const first = tier === "quality" ? QUALITY_MODEL : FAST_MODEL;
  return [...new Set([first, ...FALLBACK_MODELS])];
}

/** Per-call cap before giving up on a model and trying the next one. Full Flash on the free tier is slow. */
const CALL_TIMEOUT_MS: Record<Tier, number> = {
  quality: Number(process.env.GEMINI_QUALITY_TIMEOUT_MS || 170_000),
  fast: Number(process.env.GEMINI_FAST_TIMEOUT_MS || 45_000),
};
const MAX_RETRIES = 3;

let client: GoogleGenAI | null = null;
function ai(): GoogleGenAI {
  if (!process.env.GEMINI_API_KEY) throw new Error("GEMINI_API_KEY is not set on the server.");
  client ??= new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
  return client;
}

// ---------------------------------------------------------------------------
// Usage tracking
// ---------------------------------------------------------------------------

export type ModelUsage = { inputTokens: number; outputTokens: number; calls: number; searches: number };
export type Usage = ModelUsage & { byModel: Record<string, ModelUsage> };

export function newUsage(): Usage {
  return { inputTokens: 0, outputTokens: 0, calls: 0, searches: 0, byModel: {} };
}

export function mergeUsage(into: Usage, from: Usage): Usage {
  into.inputTokens += from.inputTokens;
  into.outputTokens += from.outputTokens;
  into.calls += from.calls;
  into.searches += from.searches;
  for (const [m, u] of Object.entries(from.byModel)) {
    const t = (into.byModel[m] ??= { inputTokens: 0, outputTokens: 0, calls: 0, searches: 0 });
    t.inputTokens += u.inputTokens;
    t.outputTokens += u.outputTokens;
    t.calls += u.calls;
    t.searches += u.searches;
  }
  return into;
}

function recordUsage(usage: Usage, model: string, res: GenerateContentResponse, searches = 0) {
  const m = res.usageMetadata;
  // Input = prompt + tool results fed back to the model. Output = visible + thinking tokens (billed as output).
  const input = (m?.promptTokenCount ?? 0) + (m?.toolUsePromptTokenCount ?? 0);
  const output = (m?.candidatesTokenCount ?? 0) + (m?.thoughtsTokenCount ?? 0);
  const one: Usage = {
    inputTokens: input,
    outputTokens: output,
    calls: 1,
    searches,
    byModel: { [model]: { inputTokens: input, outputTokens: output, calls: 1, searches } },
  };
  mergeUsage(usage, one);
}

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

export class QuotaError extends Error {
  constructor(message = "The free Gemini quota is used up for now. Daily limits reset at midnight Pacific time; per-minute limits clear within a minute. Please try again later.") {
    super(message);
    this.name = "QuotaError";
  }
}

export class AiOutputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AiOutputError";
  }
}

type ErrInfo = { status: number; message: string };

function errInfo(e: unknown): ErrInfo {
  const err = e as { status?: number; code?: number; message?: string; name?: string };
  const message = String(err?.message ?? e);
  // Our own per-call timeout (AbortSignal.timeout) surfaces as AbortError/TimeoutError (DOMException code 20).
  if (err?.name === "AbortError" || err?.name === "TimeoutError" || /operation was aborted|timed? ?out/i.test(message)) {
    return { status: 408, message: `timed out: ${message}` };
  }
  let status = Number(err?.status ?? 0);
  if (!(status >= 100 && status < 600)) status = 0;
  if (!status) {
    const m = message.match(/"code"\s*:\s*(\d{3})/);
    if (m) status = Number(m[1]);
  }
  return { status, message };
}

const isDailyQuota = (i: ErrInfo) => i.status === 429 && /per ?day|PerDay|daily/i.test(i.message);

/** Gemini 429s carry a RetryInfo hint like "retryDelay": "23s". */
function retryDelayMs(i: ErrInfo): number | null {
  const m = i.message.match(/retryDelay"?\s*:\s*"?(\d+(?:\.\d+)?)s/);
  return m ? Math.ceil(Number(m[1]) * 1000) : null;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------------------
// Core call with retry + fallback
// ---------------------------------------------------------------------------

type RawCallOpts = {
  prompt: string;
  system?: string;
  config?: GenerateContentConfig;
  thinking?: "low" | "medium" | "high";
  usage: Usage;
  /** Absolute time (ms) by which we must be done, so a route never exceeds maxDuration. */
  deadline?: number;
  /** Which model tier to use (default "fast"). */
  tier?: Tier;
  /** Use only this model (e.g. search grounding), no fallback. */
  model?: string;
  searches?: number;
  /** Return the response even if text is empty (for tool calls). */
  allowEmpty?: boolean;
};

function thinkingFor(model: string, level?: "low" | "medium" | "high"): GenerateContentConfig["thinkingConfig"] {
  if (!level) return undefined;
  // Flash-Lite models default to minimal thinking; only send levels to models that accept them.
  if (/lite/i.test(model)) return undefined;
  const map = { low: ThinkingLevel.LOW, medium: ThinkingLevel.MEDIUM, high: ThinkingLevel.HIGH } as const;
  return { thinkingLevel: map[level] };
}

export async function generate(opts: RawCallOpts): Promise<{ res: GenerateContentResponse; model: string }> {
  const tier = opts.tier ?? "fast";
  const models = opts.model ? [opts.model] : modelChain(tier);
  let modelIdx = 0;
  let lastErr: ErrInfo | null = null;
  const exhausted = new Set<string>();

  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    const model = models[modelIdx];
    const cap = modelIdx === 0 ? CALL_TIMEOUT_MS[tier] : CALL_TIMEOUT_MS.fast;
    const remaining = opts.deadline ? opts.deadline - Date.now() : cap;
    if (remaining < 4000) break;
    // Give the first model a fair cap, but keep time in reserve for a (fast) fallback.
    const reserve = modelIdx < models.length - 1 ? 30_000 : 0;
    const timeout = Math.max(4000, Math.min(cap, remaining - reserve));

    try {
      const res = await ai().models.generateContent({
        model,
        contents: opts.prompt,
        config: {
          ...opts.config,
          ...(opts.system ? { systemInstruction: opts.system } : {}),
          thinkingConfig: thinkingFor(model, opts.thinking),
          abortSignal: AbortSignal.timeout(timeout),
        },
      });
      recordUsage(opts.usage, model, res, opts.searches ?? 0);
      if (!opts.allowEmpty && !res.text?.trim()) {
        const reason = res.candidates?.[0]?.finishReason;
        lastErr = { status: 500, message: `Empty response from ${model}${reason ? ` (${reason})` : ""}` };
        if (modelIdx < models.length - 1) modelIdx++;
        continue;
      }
      return { res, model };
    } catch (e) {
      const info = errInfo(e);
      lastErr = info;
      console.warn(`[gemini] ${model} attempt ${attempt + 1} failed: ${info.status} ${info.message.slice(0, 400)}`);
      const retryable = info.status === 408 || info.status === 429 || info.status >= 500 || info.status === 0;
      if (!retryable) throw new Error(`Gemini error (${info.status}): ${info.message.slice(0, 300)}`);

      if (isDailyQuota(info)) exhausted.add(model);
      const canFallback = modelIdx < models.length - 1;

      if (info.status === 408 || isDailyQuota(info)) {
        // Slow or out of quota: don't wait, switch models if we can.
        if (canFallback) {
          modelIdx++;
          continue;
        }
        if (isDailyQuota(info)) break;
        continue;
      }
      if (info.status === 429) {
        const hint = retryDelayMs(info);
        if (canFallback && (hint === null || hint > 8000)) {
          modelIdx++;
          continue;
        }
        await sleep(Math.min(hint ?? 4000 * (attempt + 1), 20_000));
        continue;
      }
      // 503 "high demand" is common on the free tier: switch models straight away.
      if (info.status === 503 && canFallback) {
        modelIdx++;
        continue;
      }
      // Other 5xx: brief exponential backoff, then fall back.
      await sleep(1500 * 2 ** attempt);
      if (attempt >= 1 && canFallback) modelIdx++;
    }
  }

  if (lastErr && (lastErr.status === 429 || exhausted.size)) throw new QuotaError();
  if (lastErr?.status === 408) throw new Error("Gemini took too long to respond (free tier can be slow). Click retry to continue from this step.");
  throw new Error(`Gemini request failed${lastErr ? ` (${lastErr.status}): ${lastErr.message.slice(0, 200)}` : ""}`);
}

// ---------------------------------------------------------------------------
// JSON helper
// ---------------------------------------------------------------------------

/** Find the JSON object/array in a model reply (tolerates ```json fences and stray prose). */
export function extractJson(text: string): unknown {
  const t = text.trim();
  try {
    return JSON.parse(t);
  } catch {
    /* fall through */
  }
  const fenced = t.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) {
    try {
      return JSON.parse(fenced[1]);
    } catch {
      /* fall through */
    }
  }
  const start = t.search(/[[{]/);
  const end = Math.max(t.lastIndexOf("}"), t.lastIndexOf("]"));
  if (start >= 0 && end > start) return JSON.parse(t.slice(start, end + 1));
  throw new Error("No JSON found in the model response");
}

function formatZodError(err: z.ZodError): string {
  return err.issues
    .slice(0, 12)
    .map((i) => `- ${i.path.join(".") || "(root)"}: ${i.message}`)
    .join("\n");
}

export type JsonCallOpts<T extends z.ZodType> = {
  schema: T;
  prompt: string;
  system?: string;
  usage: Usage;
  deadline?: number;
  thinking?: "low" | "medium" | "high";
  tier?: Tier;
};

/**
 * Ask for JSON, validate with zod, retry once with the validation error.
 * The zod schema is also sent as the response JSON schema so the model is constrained.
 */
/**
 * Gemini compiles the response schema into a decoding constraint, and nested array/number limits
 * (e.g. 5–8 sections × 3–5 points × subsections) can exceed its state budget ("too many states").
 * So the model gets the *shape* only; zod still enforces every limit after parsing.
 */
const CONSTRAINT_KEYS = new Set(["minItems", "maxItems", "minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "minLength", "maxLength", "pattern", "format", "$schema"]);

export function toGeminiSchema(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(toGeminiSchema);
  if (!schema || typeof schema !== "object") return schema;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(schema)) {
    if (CONSTRAINT_KEYS.has(k)) continue;
    // "properties" maps names → schemas; don't treat a property *named* e.g. "pattern" as a keyword.
    out[k] = k === "properties" && v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([n, sv]) => [n, toGeminiSchema(sv)])) : toGeminiSchema(v);
  }
  return out;
}

const isSchemaRejection = (e: unknown) => /\(400\)/.test(String((e as Error)?.message)) && /schema|too many states|constraint/i.test(String((e as Error)?.message));

export async function callJson<T extends z.ZodType>(opts: JsonCallOpts<T>): Promise<{ data: z.infer<T>; model: string }> {
  const jsonSchema = toGeminiSchema(z.toJSONSchema(opts.schema, { target: "draft-7", io: "input", unrepresentable: "any" }));
  let useSchema = true;
  const system = [opts.system, "Respond with a single JSON value only. No markdown, no commentary."].filter(Boolean).join("\n\n");

  let prompt = opts.prompt;
  let lastProblem = "";
  for (let attempt = 0; attempt < 2; attempt++) {
    let out: Awaited<ReturnType<typeof generate>>;
    try {
      out = await generate({
        prompt: useSchema ? prompt : `${prompt}\n\nReturn JSON matching this JSON Schema:\n${JSON.stringify(jsonSchema)}`,
        system,
        config: useSchema ? { responseMimeType: "application/json", responseJsonSchema: jsonSchema } : { responseMimeType: "application/json" },
        thinking: opts.thinking ?? "low",
        tier: opts.tier,
        usage: opts.usage,
        deadline: opts.deadline,
      });
    } catch (e) {
      // Safety net: if Gemini still rejects the schema, fall back to plain JSON mode (zod validates either way).
      if (useSchema && isSchemaRejection(e)) {
        console.warn("[gemini] response schema rejected; retrying in plain JSON mode");
        useSchema = false;
        attempt--;
        continue;
      }
      throw e;
    }
    const { res, model } = out;
    const text = res.text ?? "";
    try {
      const parsed = extractJson(text);
      const result = opts.schema.safeParse(parsed);
      if (result.success) return { data: result.data, model };
      lastProblem = formatZodError(result.error);
    } catch (e) {
      lastProblem = (e as Error).message;
    }
    prompt =
      `${opts.prompt}\n\n---\nYour previous reply did not match the required JSON shape. Problems:\n${lastProblem}\n` +
      `Previous reply (truncated):\n${text.slice(0, 1500)}\n\nReturn corrected JSON only.`;
  }
  throw new AiOutputError(`The AI returned malformed data twice. ${lastProblem.slice(0, 300)}`);
}

// ---------------------------------------------------------------------------
// Google Search grounding (paid tier only) + URL context
// ---------------------------------------------------------------------------

export type GroundedResult = { text: string; sources: { title: string; url: string }[]; queries: string[] };

/** One grounded search call. Only usable when SEARCH_MODEL is configured (not on the free tier). */
export async function groundedSearch(prompt: string, usage: Usage, deadline?: number): Promise<GroundedResult> {
  if (!SEARCH_MODEL) throw new Error("Google Search grounding is not configured");
  const { res } = await generate({
    prompt,
    model: SEARCH_MODEL,
    config: { tools: [{ googleSearch: {} }] },
    usage,
    deadline,
    searches: 1,
  });
  const meta = res.candidates?.[0]?.groundingMetadata;
  const sources = (meta?.groundingChunks ?? [])
    .map((c) => ({ title: c.web?.title ?? c.web?.domain ?? "", url: c.web?.uri ?? "" }))
    .filter((s) => s.url);
  return { text: res.text ?? "", sources, queries: meta?.webSearchQueries ?? [] };
}

/** Read a page through Gemini's URL context tool (used for JS-heavy pages). */
export async function readUrlWithGemini(url: string, usage: Usage, deadline?: number): Promise<string> {
  const { res } = await generate({
    prompt:
      `Read ${url} and report, as plain text, everything a marketer would need: what the business sells ` +
      `(product/service names, materials, prices), who it's for, location/market, tone, and the main headings on the page. ` +
      `Max 400 words. If the page can't be read, reply exactly: UNREADABLE`,
    config: { tools: [{ urlContext: {} }] },
    tier: "fast",
    usage,
    deadline,
  });
  const text = (res.text ?? "").trim();
  if (!text || /^UNREADABLE/i.test(text)) throw new Error("URL context could not read the page");
  return text;
}
