/** Phase 4 — Outline: one article per call (client runs 2–3 in parallel). */
import "server-only";
import { callJson, newUsage, QUALITY_MODEL } from "../gemini";
import { outlinePrompt } from "../prompts/outline";
import { STRATEGIST, siblingTitles } from "../prompts/shared";
import { OutlineSchema, type Plan } from "../schemas";
import { advanceStatus, getOutlines, HttpError, insertOutline, log, patchState, type ProjectRow } from "../db";

export function articleAt(plan: Plan, index: number) {
  const ci = Math.floor(index / 3);
  const ai = index % 3;
  const category = plan.categories[ci];
  const article = category?.articles[ai];
  if (!category || !article) throw new HttpError(400, `No article at index ${index}`);
  return { category: category.name, article };
}

export function sitePages(project: ProjectRow) {
  const ex = project.state.explore;
  if (!ex) return [];
  const read = ex.pages.filter((p) => p.via !== "failed").map((p) => ({ url: p.url, title: p.title }));
  const more = ex.candidates.slice(0, 20).map((c) => ({ url: c.href, title: c.text }));
  return [...read, ...more];
}

export function fallbackNote(model: string): string {
  return model === QUALITY_MODEL ? "" : ` (written with ${model} because ${QUALITY_MODEL} was busy or slow)`;
}

export async function outlineStep(project: ProjectRow, articleIndex: number, deadline: number): Promise<{ done: boolean; created: boolean }> {
  if (!project.plan || !project.profile) throw new HttpError(409, "The plan isn't ready yet");
  if (!Number.isInteger(articleIndex) || articleIndex < 0 || articleIndex > 8) throw new HttpError(400, "articleIndex must be 0..8");

  const existing = await getOutlines(project.id);
  if (existing.some((o) => o.article_index === articleIndex)) return { done: await maybeAdvance(project, existing.length), created: false };

  const { category, article } = articleAt(project.plan, articleIndex);
  const usage = newUsage();
  const { data: outline, model } = await callJson({
    schema: OutlineSchema,
    system: STRATEGIST,
    prompt: outlinePrompt({
      profile: project.profile,
      research: project.research,
      category,
      article,
      siblings: siblingTitles(project.plan, articleIndex),
      sitePages: sitePages(project),
    }),
    usage,
    deadline,
    tier: "quality",
  });

  const row = await insertOutline({ project_id: project.id, category, article_index: articleIndex, title: outline.title, content: outline });
  if (!row) return { done: await maybeAdvance(project), created: false }; // a parallel request won the race
  await log(
    project.id,
    "outline",
    `Wrote outline ${articleIndex + 1}/9: "${outline.title}" — ${outline.sections.length} sections, ${outline.faq.length} FAQs, ~${outline.estimatedWords} words${fallbackNote(model)}`,
    { usage, detail: { articleIndex, model } },
  );
  return { done: await maybeAdvance(project), created: true };
}

async function maybeAdvance(project: ProjectRow, count?: number): Promise<boolean> {
  const n = count ?? (await getOutlines(project.id)).length;
  if (n >= 9) {
    if (await advanceStatus(project.id, "outlining", "reviewing")) {
      await patchState(project, { review: {} });
    }
    return true;
  }
  return false;
}
