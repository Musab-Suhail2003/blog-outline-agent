/** Builds the full project state returned by GET /api/projects/:id. */
import "server-only";
import { getLogs, getOutlines, requireProject } from "./db";
import { estimateCost, type UsageByModel } from "./pricing";
import { FAST_MODEL, QUALITY_MODEL, SEARCH_MODEL } from "./gemini";

export async function projectState(id: string) {
  const [project, outlines, logs] = await Promise.all([requireProject(id), getOutlines(id), getLogs(id)]);

  // Cost: sum per-model usage recorded on each log row (prices differ per model).
  const byModel: UsageByModel = {};
  const revise: UsageByModel = {};
  let reviseCount = 0;
  for (const l of logs) {
    const bm = (l.detail?.byModel ?? null) as UsageByModel | null;
    if (!bm) continue;
    const target = l.phase === "revise" ? revise : byModel;
    if (l.phase === "revise") reviseCount++;
    for (const [m, u] of Object.entries(bm)) {
      const t = (target[m] ??= { inputTokens: 0, outputTokens: 0, calls: 0, searches: 0 });
      t.inputTokens += u.inputTokens;
      t.outputTokens += u.outputTokens;
      t.calls = (t.calls ?? 0) + (u.calls ?? 0);
      t.searches = (t.searches ?? 0) + (u.searches ?? 0);
    }
  }
  const runCost = estimateCost(byModel);
  const reviseCost = estimateCost(revise);

  const { state, ...rest } = project;
  delete (rest as Partial<typeof project>).lock_until;
  return {
    project: {
      ...rest,
      explore: state.explore ? { pages: state.explore.pages, jsFallbackUsed: !!state.explore.jsFallbackUsed } : null,
      researchTopics: state.research?.topics?.map((t) => ({ topic: t.topic, query: t.query, competitors: t.competitors, grounded: t.grounded })) ?? [],
      reviewState: state.review ?? null,
    },
    outlines,
    logs: logs.map((l) => ({
      id: l.id,
      phase: l.phase,
      message: l.message,
      input_tokens: l.input_tokens,
      output_tokens: l.output_tokens,
      ai_calls: l.ai_calls,
      created_at: l.created_at,
    })),
    cost: {
      aiCalls: project.total_ai_calls,
      inputTokens: project.total_input_tokens,
      outputTokens: project.total_output_tokens,
      searches: project.total_search_calls,
      estRunCostUsd: runCost,
      estReviseCostUsd: reviseCost,
      reviseCount,
      byModel,
    },
    models: { quality: QUALITY_MODEL, fast: FAST_MODEL, search: SEARCH_MODEL || null },
  };
}

export type ProjectStateResponse = Awaited<ReturnType<typeof projectState>>;
