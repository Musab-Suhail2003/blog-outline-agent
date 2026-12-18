/** Phase 3 — Plan: 3 categories × 3 article titles in one call. */
import "server-only";
import { callJson, newUsage } from "../gemini";
import { planPrompt } from "../prompts/plan";
import { STRATEGIST } from "../prompts/shared";
import { PlanSchema } from "../schemas";
import { log, patchState, type ProjectRow } from "../db";

export async function planStep(project: ProjectRow, deadline: number): Promise<{ done: boolean }> {
  if (project.plan) {
    if (project.status === "planning") await patchState(project, {}, { status: "outlining" });
    return { done: true };
  }
  if (!project.profile) throw new Error("Explore phase hasn't finished yet");

  const usage = newUsage();
  const { data: plan, model } = await callJson({
    schema: PlanSchema,
    system: STRATEGIST,
    prompt: planPrompt(project.profile, project.research),
    usage,
    deadline,
    tier: "fast",
  });

  // Guard against duplicate titles (the outline + review steps rely on distinct articles).
  const titles = plan.categories.flatMap((c) => c.articles.map((a) => a.title.trim().toLowerCase()));
  if (new Set(titles).size !== titles.length) throw new Error("The plan contained duplicate titles; retrying will produce a new plan.");

  await patchState(project, {}, { plan, status: "outlining", error: null });
  await log(project.id, "plan", `Planned 3 categories × 3 articles: ${plan.categories.map((c) => `"${c.name}"`).join(", ")}`, {
    usage,
    detail: { model },
  });
  for (const c of plan.categories) {
    await log(project.id, "plan", `Category "${c.name}" — ${c.whyThisCategory}`);
  }
  return { done: true };
}
