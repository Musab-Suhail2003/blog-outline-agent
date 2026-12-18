/**
 * Supabase server client + queries. Server-side only (service role key).
 */
import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Outline, OutlineReview, Plan, Profile, Research } from "./schemas";
import type { Usage } from "./gemini";

let client: SupabaseClient | null = null;

export function db(): SupabaseClient {
  if (client) return client;
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) throw new Error("Supabase is not configured (SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY).");
  client = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  return client;
}

// ---------------------------------------------------------------- types

export type ProjectStatus = "new" | "exploring" | "researching" | "planning" | "outlining" | "reviewing" | "ready" | "error";
export type OutlineStatus = "pending" | "approved" | "disapproved" | "rewriting";

export type ExploreState = {
  pages: { url: string; title: string; findings: string; via: "fetch" | "url_context" | "failed" }[];
  candidates: { href: string; text: string }[];
  nextUrl?: string | null;
  nextReason?: string;
  profileDraft?: Partial<Profile>;
  done?: boolean;
  jsFallbackUsed?: boolean;
};

export type ResearchTopicResult = {
  topic: string;
  query: string;
  summary: string;
  competitors: { name: string; url: string; verified: boolean; blogTopics: string[]; whatTheyPublish: string }[];
  commonQuestions: string[];
  contentGaps: string[];
  keywordIdeas: string[];
  rankingContent: string[];
  sources: { title: string; url: string }[];
  grounded: boolean;
};

export type ProjectState = {
  explore?: ExploreState;
  research?: { topics: ResearchTopicResult[] };
  review?: { scored?: boolean; done?: boolean };
};

export type ProjectRow = {
  id: string;
  url: string;
  domain: string;
  status: ProjectStatus;
  profile: Profile | null;
  research: Research | null;
  plan: Plan | null;
  state: ProjectState;
  error: string | null;
  lock_until: string | null;
  total_input_tokens: number;
  total_output_tokens: number;
  total_ai_calls: number;
  total_search_calls: number;
  created_at: string;
  updated_at: string;
};

export type OutlineRow = {
  id: string;
  project_id: string;
  category: string;
  article_index: number;
  title: string;
  content: Outline;
  status: OutlineStatus;
  version: number;
  review: OutlineReview | null;
  approved_at: string | null;
  created_at: string;
  updated_at: string;
};

export type LogRow = {
  id: number;
  project_id: string;
  phase: string;
  message: string;
  detail: Record<string, unknown> | null;
  input_tokens: number | null;
  output_tokens: number | null;
  ai_calls: number;
  created_at: string;
};

function check<T>(res: { data: T; error: { message: string } | null }, what: string): T {
  if (res.error) throw new Error(`Database error (${what}): ${res.error.message}`);
  return res.data;
}

// ---------------------------------------------------------------- projects

export async function getProject(id: string): Promise<ProjectRow | null> {
  const res = await db().from("projects").select("*").eq("id", id).maybeSingle();
  return check(res, "get project") as ProjectRow | null;
}

export async function requireProject(id: string): Promise<ProjectRow> {
  const p = await getProject(id);
  if (!p) throw new HttpError(404, "Project not found");
  return p;
}

export async function getProjectByDomain(domain: string): Promise<ProjectRow | null> {
  const res = await db().from("projects").select("*").eq("domain", domain).maybeSingle();
  return check(res, "find project") as ProjectRow | null;
}

export async function listProjects(limit = 12) {
  const res = await db()
    .from("projects")
    .select("id, url, domain, status, businessName:profile->>businessName, updated_at")
    .neq("status", "error")
    .order("updated_at", { ascending: false })
    .limit(limit);
  return check(res, "list projects") as unknown as {
    id: string;
    url: string;
    domain: string;
    status: ProjectStatus;
    businessName: string | null;
    updated_at: string;
  }[];
}

/** Create a project, or return the existing one for the same domain (unique constraint wins races). */
export async function createOrGetProject(url: string, domain: string): Promise<{ project: ProjectRow; created: boolean }> {
  const existing = await getProjectByDomain(domain);
  if (existing) return { project: existing, created: false };
  const res = await db().from("projects").insert({ url, domain }).select("*").single();
  if (res.error) {
    // 23505 = unique violation: someone else created it a moment ago.
    if ((res.error as { code?: string }).code === "23505") {
      const again = await getProjectByDomain(domain);
      if (again) return { project: again, created: false };
    }
    throw new Error(`Database error (create project): ${res.error.message}`);
  }
  return { project: res.data as ProjectRow, created: true };
}

export async function deleteProject(id: string) {
  const res = await db().from("projects").delete().eq("id", id);
  check(res, "delete project");
}

export async function updateProject(id: string, patch: Partial<Omit<ProjectRow, "id" | "created_at" | "updated_at">>) {
  const res = await db().from("projects").update(patch).eq("id", id);
  check(res, "update project");
}

/** Merge into projects.state without clobbering other phases' keys. */
export async function patchState(project: ProjectRow, patch: Partial<ProjectState>, extra: Partial<ProjectRow> = {}) {
  const fresh = await requireProject(project.id);
  const state = { ...fresh.state, ...patch };
  await updateProject(project.id, { state, ...extra });
  project.state = state;
  Object.assign(project, extra);
}

/** Move status from → to only if it is still `from` (safe under parallel requests). Returns true if moved. */
export async function advanceStatus(id: string, from: ProjectStatus, to: ProjectStatus): Promise<boolean> {
  const res = await db().from("projects").update({ status: to, error: null }).eq("id", id).eq("status", from).select("id");
  return (check(res, "advance status") as { id: string }[]).length === 1;
}

/**
 * Take a short lease on a project so only one browser tab runs a step at a time.
 * Returns false if another request holds it.
 */
export async function acquireLock(id: string, seconds: number): Promise<boolean> {
  const now = new Date();
  const until = new Date(now.getTime() + seconds * 1000).toISOString();
  const res = await db()
    .from("projects")
    .update({ lock_until: until })
    .eq("id", id)
    .or(`lock_until.is.null,lock_until.lt.${now.toISOString()}`)
    .select("id");
  return (check(res, "lock") as { id: string }[]).length === 1;
}

export async function releaseLock(id: string) {
  const res = await db().from("projects").update({ lock_until: null }).eq("id", id);
  check(res, "unlock");
}

// ---------------------------------------------------------------- logs + usage

/**
 * Write one plain-English agent log line. If usage is passed, its tokens are stored on the
 * row (with a per-model breakdown in detail, for cost estimates) and added to the project
 * totals atomically.
 */
export async function log(projectId: string, phase: string, message: string, opts: { detail?: Record<string, unknown>; usage?: Usage } = {}) {
  const u = opts.usage;
  const hasUsage = !!u && (u.calls > 0 || u.inputTokens > 0 || u.outputTokens > 0);
  const detail = { ...(opts.detail ?? {}), ...(hasUsage ? { byModel: u!.byModel } : {}) };
  const res = await db()
    .from("agent_logs")
    .insert({
      project_id: projectId,
      phase,
      message,
      detail: Object.keys(detail).length ? detail : null,
      input_tokens: hasUsage ? u!.inputTokens : null,
      output_tokens: hasUsage ? u!.outputTokens : null,
      ai_calls: hasUsage ? u!.calls : 0,
    });
  check(res, "write log");
  if (hasUsage) {
    const rpc = await db().rpc("add_project_usage", {
      p_id: projectId,
      p_input: u!.inputTokens,
      p_output: u!.outputTokens,
      p_calls: u!.calls,
      p_searches: u!.searches,
    });
    check(rpc, "add usage");
  }
}

export async function getLogs(projectId: string, afterId = 0): Promise<LogRow[]> {
  const res = await db().from("agent_logs").select("*").eq("project_id", projectId).gt("id", afterId).order("id", { ascending: true }).limit(500);
  return check(res, "get logs") as LogRow[];
}

// ---------------------------------------------------------------- outlines

export async function getOutlines(projectId: string): Promise<OutlineRow[]> {
  const res = await db().from("outlines").select("*").eq("project_id", projectId).order("article_index", { ascending: true });
  return check(res, "get outlines") as OutlineRow[];
}

export async function getOutline(id: string): Promise<OutlineRow | null> {
  const res = await db().from("outlines").select("*").eq("id", id).maybeSingle();
  return check(res, "get outline") as OutlineRow | null;
}

/** Insert one outline; returns null if it already exists (idempotent under retries / double clicks). */
export async function insertOutline(row: { project_id: string; category: string; article_index: number; title: string; content: Outline }): Promise<OutlineRow | null> {
  const res = await db().from("outlines").upsert(row, { onConflict: "project_id,article_index", ignoreDuplicates: true }).select("*");
  const rows = check(res, "insert outline") as OutlineRow[];
  return rows[0] ?? null;
}

/**
 * Update exactly one outline row by id. Every write to an outline goes through here,
 * so "rewrite one outline" can never touch its siblings.
 */
export async function updateOutline(id: string, patch: Partial<Pick<OutlineRow, "title" | "content" | "status" | "version" | "review" | "approved_at">>) {
  const res = await db().from("outlines").update(patch).eq("id", id).select("*");
  const rows = check(res, "update outline") as OutlineRow[];
  if (rows.length !== 1) throw new Error(`Expected to update exactly one outline, updated ${rows.length}`);
  return rows[0];
}

export async function saveOutlineVersion(o: OutlineRow, instructions: string | null) {
  const res = await db().from("outline_versions").insert({ outline_id: o.id, version: o.version, content: o.content, instructions });
  check(res, "save version");
}

/** Approve several outlines of one project at once (skips any mid-rewrite). Returns the updated rows. */
export async function approveOutlines(projectId: string, ids: string[]): Promise<OutlineRow[]> {
  if (!ids.length) return [];
  const res = await db()
    .from("outlines")
    .update({ status: "approved", approved_at: new Date().toISOString() })
    .eq("project_id", projectId)
    .in("id", ids)
    .neq("status", "rewriting")
    .select("*");
  return check(res, "approve outlines") as OutlineRow[];
}

/** Permanently delete rejected outlines of one project (their version history cascades). Never deletes approved ones. */
export async function deleteOutlines(projectId: string, ids: string[]): Promise<OutlineRow[]> {
  if (!ids.length) return [];
  const res = await db()
    .from("outlines")
    .delete()
    .eq("project_id", projectId)
    .in("id", ids)
    .neq("status", "approved")
    .neq("status", "rewriting")
    .select("*");
  return check(res, "delete outlines") as OutlineRow[];
}

export async function deleteUnapprovedOutlines(projectId: string) {
  const res = await db().from("outlines").delete().eq("project_id", projectId).neq("status", "approved");
  check(res, "delete outlines");
}

// ---------------------------------------------------------------- rate limiting

/** Returns true if allowed (and records the event). */
export async function rateLimit(ip: string, action: string, maxPerHour: number): Promise<boolean> {
  const since = new Date(Date.now() - 3600_000).toISOString();
  const res = await db().from("rate_events").select("id", { count: "exact", head: true }).eq("ip", ip).eq("action", action).gte("created_at", since);
  if (res.error) throw new Error(`Database error (rate limit): ${res.error.message}`);
  if ((res.count ?? 0) >= maxPerHour) return false;
  const ins = await db().from("rate_events").insert({ ip, action });
  check(ins, "rate event");
  return true;
}

// ---------------------------------------------------------------- errors

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
