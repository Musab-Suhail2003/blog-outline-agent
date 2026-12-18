import type { NextRequest } from "next/server";
import { handle, isUuid, json } from "@/lib/api";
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
