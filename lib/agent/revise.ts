/**
 * Disapprove → targeted rewrite of ONE outline. Every write goes through updateOutline(id),
 * which updates exactly one row by primary key and fails if anything else would change.
 */
import "server-only";
import { callJson, newUsage } from "../gemini";
import { instructionCheckPrompt, userRevisionPrompt } from "../prompts/revise";
import { STRATEGIST, siblingTitles } from "../prompts/shared";
import { InstructionCheckSchema, OutlineSchema, type Outline } from "../schemas";
import { HttpError, log, requireProject, saveOutlineVersion, updateOutline, type OutlineRow } from "../db";
import { fallbackNote, sitePages } from "./outline";

export const MAX_INSTRUCTIONS = 1000;

export async function reviseOutline(outline: OutlineRow, instructions: string, deadline: number): Promise<OutlineRow> {
  const text = instructions.trim();
  if (!text) throw new HttpError(400, "Please say what to change.");
  if (text.length > MAX_INSTRUCTIONS) throw new HttpError(400, `Instructions are too long (max ${MAX_INSTRUCTIONS} characters).`);
  if (outline.status === "rewriting" && Date.now() - new Date(outline.updated_at).getTime() < 5 * 60_000) {
    throw new HttpError(409, "This outline is already being rewritten.");
  }

  const project = await requireProject(outline.project_id);
  if (!project.profile || !project.plan) throw new HttpError(409, "Project isn't ready");

  const previousStatus = outline.status;
  await saveOutlineVersion(outline, text);
  await updateOutline(outline.id, { status: "rewriting" });

  const usage = newUsage();
  try {
    const siblings = siblingTitles(project.plan, outline.article_index);
    const base = { profile: project.profile, research: project.research, outline: outline.content, instructions: text, siblings, sitePages: sitePages(project) };

    let { data: rewritten, model } = await callJson({ schema: OutlineSchema, system: STRATEGIST, prompt: userRevisionPrompt(base), usage, deadline, tier: "quality" });

    // Quick self-check that the instructions were followed; retry once if not (time permitting).
    let check = await checkInstructions(outline.content, rewritten, text, usage, deadline);
    let retried = false;
    if (!check.followed && deadline - Date.now() > 90_000) {
      retried = true;
      ({ data: rewritten, model } = await callJson({
        schema: OutlineSchema,
        system: STRATEGIST,
        prompt: userRevisionPrompt({ ...base, previousAttemptProblem: check.missing }),
        usage,
        deadline,
        tier: "quality",
      }));
      check = await checkInstructions(outline.content, rewritten, text, usage, deadline);
    }

    const updated = await updateOutline(outline.id, {
      content: rewritten,
      title: rewritten.title,
      status: "pending",
      version: outline.version + 1,
      review: null, // the old quality score described the old version
      approved_at: null,
    });
    await log(
      project.id,
      "revise",
      `Rewrote "${outline.title}"${rewritten.title !== outline.title ? ` → "${rewritten.title}"` : ""} → user asked: ${text.slice(0, 160)}${
        check.followed ? "" : ` (self-check: may not fully cover "${check.missing}")`
      }${retried ? " — took a second pass to follow the instructions" : ""}${fallbackNote(model)}`,
      { usage, detail: { outlineId: outline.id, version: updated.version } },
    );
    return updated;
  } catch (e) {
    // Put the card back the way it was so the user can try again.
    await updateOutline(outline.id, { status: previousStatus === "rewriting" ? "pending" : previousStatus }).catch(() => {});
    if (usage.calls) await log(project.id, "revise", `Rewrite of "${outline.title}" failed: ${(e as Error).message}`, { usage }).catch(() => {});
    throw e;
  }
}

async function checkInstructions(before: Outline, after: Outline, instructions: string, usage: ReturnType<typeof newUsage>, deadline: number) {
  try {
    const { data } = await callJson({ schema: InstructionCheckSchema, prompt: instructionCheckPrompt(before, after, instructions), usage, deadline, tier: "fast" });
    return data;
  } catch {
    return { followed: true, missing: "" }; // the check is best-effort
  }
}
