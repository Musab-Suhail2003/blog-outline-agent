/**
 * Phase 5 — Self-review. First call scores every outline in one go; each following call
 * rewrites ONE weak outline (with the critique) and re-scores it. Then the project is ready.
 */
import "server-only";
import { callJson, newUsage } from "../gemini";
import { reviewBatchPrompt, reviewSinglePrompt, REVIEW_SYSTEM } from "../prompts/review";
import { reviseWithCritiquePrompt } from "../prompts/outline";
import { STRATEGIST, siblingTitles } from "../prompts/shared";
import { CRITERIA, CRITERIA_LABELS, OutlineSchema, ReviewBatchSchema, SingleReviewSchema, averageScore, needsRewrite, type OutlineReview, type Scores } from "../schemas";
import { getOutlines, log, patchState, saveOutlineVersion, updateOutline, type ProjectRow } from "../db";
import { fallbackNote, sitePages } from "./outline";

function critiqueText(r: { scores: Scores; weakness: string }): string {
  const low = CRITERIA.filter((c) => r.scores[c] < 4).map((c) => `${CRITERIA_LABELS[c]}: ${r.scores[c]}/5`);
  return `${r.weakness}${low.length ? `\nLow scores — ${low.join("; ")}` : ""}`;
}

export async function reviewStep(project: ProjectRow, deadline: number): Promise<{ done: boolean }> {
  if (!project.profile || !project.plan) throw new Error("Nothing to review yet");
  const outlines = await getOutlines(project.id);
  const reviewState = project.state.review ?? {};

  // Step 1: score every unreviewed outline in one call.
  if (!reviewState.scored) {
    const todo = outlines.filter((o) => !o.review);
    if (todo.length) {
      const usage = newUsage();
      const competitors = (project.research?.competitors ?? []).map((c) => c.name).join(", ");
      const { data } = await callJson({
        schema: ReviewBatchSchema,
        system: REVIEW_SYSTEM,
        prompt: reviewBatchPrompt(project.profile, todo.map((o) => ({ articleIndex: o.article_index, outline: o.content })), competitors),
        usage,
        deadline,
        tier: "quality",
      });

      const weak: string[] = [];
      let sum = 0;
      let n = 0;
      for (const o of todo) {
        const r = data.reviews.find((x) => x.articleIndex === o.article_index);
        if (!r) continue;
        const review: OutlineReview = { scores: r.scores, average: averageScore(r.scores), weakness: r.weakness, needsRewrite: needsRewrite(r.scores) };
        // Approved outlines are the user's call: score them, but never rewrite them.
        if (o.status === "approved") review.needsRewrite = false;
        await updateOutline(o.id, { review });
        sum += review.average;
        n++;
        if (review.needsRewrite) weak.push(`"${o.title}" (${review.average.toFixed(1)}: ${r.weakness})`);
      }
      const avg = n ? (sum / n).toFixed(1) : "–";
      await log(
        project.id,
        "review",
        weak.length
          ? `Reviewed ${n} outlines → average ${avg}/5; ${weak.length} need a rewrite: ${weak.join("; ")}`
          : `Reviewed ${n} outlines → average ${avg}/5; all passed the quality bar (avg ≥ 4, nothing ≤ 2)`,
        { usage },
      );
    }
    await patchState(project, { review: { ...reviewState, scored: true } }, { error: null });
    return { done: false };
  }

  // Step 2..n: rewrite one weak outline per call.
  const next = outlines.find((o) => o.review?.needsRewrite && !o.review.rewritten && o.status !== "approved");
  if (!next) {
    await patchState(project, { review: { ...reviewState, done: true } }, { status: "ready", error: null });
    const scored = outlines.filter((o) => o.review);
    const avg = scored.length ? (scored.reduce((a, o) => a + (o.review?.average ?? 0), 0) / scored.length).toFixed(1) : "–";
    await log(project.id, "review", `Done · all ${outlines.length} outlines ready for your review (average quality ${avg}/5)`);
    return { done: true };
  }

  const before = next.review!;
  const usage = newUsage();
  const siblings = siblingTitles(project.plan, next.article_index);
  const { data: rewritten, model } = await callJson({
    schema: OutlineSchema,
    system: STRATEGIST,
    prompt: reviseWithCritiquePrompt({
      profile: project.profile,
      research: project.research,
      outline: next.content,
      critique: critiqueText(before),
      siblings,
      sitePages: sitePages(project),
    }),
    usage,
    deadline,
    tier: "quality",
  });
  const { data: rescore } = await callJson({
    schema: SingleReviewSchema,
    system: REVIEW_SYSTEM,
    prompt: reviewSinglePrompt(project.profile, rewritten, siblings),
    usage,
    deadline,
    tier: "fast",
  });

  const after = averageScore(rescore.scores);
  // Keep whichever version scored better (a rewrite shouldn't make things worse).
  const improved = after >= before.average;
  if (improved) {
    await saveOutlineVersion(next, `Self-review rewrite: ${before.weakness}`);
    await updateOutline(next.id, {
      content: rewritten,
      title: rewritten.title,
      version: next.version + 1,
      review: {
        scores: rescore.scores,
        average: after,
        weakness: rescore.weakness,
        needsRewrite: false,
        rewritten: true,
        before: { average: before.average, weakness: before.weakness },
      },
    });
  } else {
    await updateOutline(next.id, { review: { ...before, needsRewrite: false, rewritten: true } });
  }
  await log(
    project.id,
    "review",
    improved
      ? `Reviewed outlines → "${next.title}" was weak (score ${before.average.toFixed(1)}: ${before.weakness}); rewrote it → new score ${after.toFixed(1)}${fallbackNote(model)}`
      : `Tried to improve "${next.title}" (score ${before.average.toFixed(1)}) but the rewrite scored ${after.toFixed(1)}, so kept the original`,
    { usage, detail: { outlineId: next.id, before: before.average, after } },
  );
  return { done: false };
}
