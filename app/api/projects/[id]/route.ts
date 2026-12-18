import type { NextRequest } from "next/server";
import { clientIp, handle, isUuid, json } from "@/lib/api";
import { deleteProject, getProject, rateLimit } from "@/lib/db";
import { projectState } from "@/lib/state";

export const maxDuration = 60;

/** GET /api/projects/:id → full state: profile, research, outlines, log, cost. */
export async function GET(_req: NextRequest, ctx: RouteContext<"/api/projects/[id]">) {
  return handle(async () => {
    const { id } = await ctx.params;
    if (!isUuid(id)) return json({ error: "Invalid project id" }, 400);
    return json(await projectState(id));
  });
}

/**
 * DELETE /api/projects/:id → permanently delete a website's project: outlines (saved ones too),
 * version history and agent log all cascade. Rate-limited because the list is shared and has no login.
 */
export async function DELETE(req: NextRequest, ctx: RouteContext<"/api/projects/[id]">) {
  return handle(async () => {
    const { id } = await ctx.params;
    if (!isUuid(id)) return json({ error: "Invalid project id" }, 400);
    const project = await getProject(id);
    if (!project) return json({ ok: true, deleted: false }); // already gone
    const limit = Number(process.env.RATE_LIMIT_DELETES_PER_HOUR || 10);
    if (!(await rateLimit(clientIp(req), "delete_project", limit))) {
      return json({ error: `Limit reached: ${limit} deletions per hour. Try again later.` }, 429);
    }
    await deleteProject(id);
    return json({ ok: true, deleted: true, domain: project.domain });
  });
}
