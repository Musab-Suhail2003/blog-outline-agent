/** Shared helpers for route handlers. */
import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import { AiOutputError, QuotaError } from "./gemini";
import { acquireLock, HttpError, log, releaseLock, requireProject, updateProject, type ProjectRow } from "./db";

/** Agent routes run up to this long; keep in sync with `export const maxDuration` in those routes. */
export const AGENT_MAX_DURATION = 300;
/** Stop starting new AI calls this long before the platform limit. */
const SAFETY_MS = 25_000;

export function json(data: unknown, status = 200) {
  return NextResponse.json(data, { status, headers: { "Cache-Control": "no-store" } });
}

export function clientIp(req: NextRequest): string {
  const fwd = req.headers.get("x-forwarded-for");
  return (fwd?.split(",")[0] || req.headers.get("x-real-ip") || "unknown").trim();
}

export function errorMessage(e: unknown): { status: number; message: string } {
  if (e instanceof HttpError) return { status: e.status, message: e.message };
  if (e instanceof QuotaError) return { status: 429, message: e.message };
  if (e instanceof AiOutputError) return { status: 502, message: e.message };
  const msg = e instanceof Error ? e.message : String(e);
  return { status: 500, message: msg || "Something went wrong" };
}

export function handle(fn: () => Promise<Response>): Promise<Response> {
  return fn().catch((e) => {
    const { status, message } = errorMessage(e);
    if (status >= 500) console.error("[api]", e);
    return json({ error: message }, status);
  });
}

export const isUuid = (s: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);

/**
 * Run one bounded pipeline step for a project:
 *  - takes a short lock so two tabs can't run the same step twice
 *  - gives the step a deadline so it finishes before the function time limit
 *  - records errors on the project + in the agent log so the UI can show them and offer a retry
 */
export async function runStep<T extends object>(
  id: string,
  phase: string,
  fn: (project: ProjectRow, deadline: number) => Promise<T>,
  opts: { lock?: boolean } = {},
): Promise<Response> {
  if (!isUuid(id)) return json({ error: "Invalid project id" }, 400);
  const deadline = Date.now() + AGENT_MAX_DURATION * 1000 - SAFETY_MS;
  const useLock = opts.lock ?? true;

  return handle(async () => {
    const project = await requireProject(id);
    if (useLock && !(await acquireLock(id, AGENT_MAX_DURATION))) {
      return json({ busy: true, message: "Another tab is already running this step" }, 409);
    }
    try {
      const result = await fn(project, deadline);
      return json(result);
    } catch (e) {
      const { status, message } = errorMessage(e);
      // 400/409 are "not now" answers (bad input, busy, wrong phase), not run failures worth showing.
      if (status !== 400 && status !== 409) await updateProject(id, { error: message }).catch(() => {});
      // HttpErrors from steps are already user-facing and logged where they happen.
      if (!(e instanceof HttpError)) await log(id, "error", `${phaseLabel(phase)} step failed: ${message}`).catch(() => {});
      if (status >= 500) console.error(`[${phase}]`, e);
      return json({ error: message }, status);
    } finally {
      if (useLock) await releaseLock(id).catch(() => {});
    }
  });
}

function phaseLabel(p: string) {
  return p.charAt(0).toUpperCase() + p.slice(1);
}
