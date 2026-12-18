import type { NextRequest } from "next/server";
import { clientIp, runStep } from "@/lib/api";
import { deleteUnapprovedOutlines, getOutlines, HttpError, log, patchState, rateLimit } from "@/lib/db";

export const maxDuration = 60;

/**
 * POST /api/projects/:id/regenerate → keep approved outlines, delete the rest, and send the
 * project back to the outline phase so the client rewrites the missing ones from the plan.
 */
export async function POST(req: NextRequest, ctx: RouteContext<"/api/projects/[id]/regenerate">) {
  const { id } = await ctx.params;
  const limit = Number(process.env.RATE_LIMIT_PROJECTS_PER_HOUR || 5);
  return runStep(id, "regenerate", async (project) => {
    if (!project.plan) throw new HttpError(409, "This website hasn't been planned yet");
    if (!["ready", "reviewing", "outlining"].includes(project.status)) throw new HttpError(409, "Wait for the current run to finish");
    if (!(await rateLimit(clientIp(req), "regenerate", limit))) throw new HttpError(429, "Too many regenerations this hour. Try again later.");
    const before = await getOutlines(id);
    await deleteUnapprovedOutlines(id);
    const kept = before.filter((o) => o.status === "approved").length;
    await patchState(project, { review: {} }, { status: "outlining", error: null });
    await log(id, "start", `Regenerating ${before.length - kept} unapproved outline${before.length - kept === 1 ? "" : "s"} (keeping ${kept} approved)`);
    return { ok: true };
  });
}
