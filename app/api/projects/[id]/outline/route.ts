import type { NextRequest } from "next/server";
import { runStep } from "@/lib/api";
import { outlineStep } from "@/lib/agent/outline";

export const maxDuration = 300;

/** POST /api/projects/:id/outline { articleIndex } → write ONE outline. Runs in parallel, so no project lock. */
export async function POST(req: NextRequest, ctx: RouteContext<"/api/projects/[id]/outline">) {
  const { id } = await ctx.params;
  const body = (await req.json().catch(() => ({}))) as { articleIndex?: number };
  return runStep(id, "outline", (project, deadline) => outlineStep(project, Number(body.articleIndex), deadline), { lock: false });
}
