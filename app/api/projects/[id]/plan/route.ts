import type { NextRequest } from "next/server";
import { runStep } from "@/lib/api";
import { planStep } from "@/lib/agent/plan";

export const maxDuration = 300;

/** POST /api/projects/:id/plan → run one bounded plan step. Safe to call repeatedly. */
export async function POST(_req: NextRequest, ctx: RouteContext<"/api/projects/[id]/plan">) {
  const { id } = await ctx.params;
  return runStep(id, "plan", (project, deadline) => planStep(project, deadline));
}
