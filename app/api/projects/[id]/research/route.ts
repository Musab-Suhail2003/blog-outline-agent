import type { NextRequest } from "next/server";
import { runStep } from "@/lib/api";
import { researchStep } from "@/lib/agent/research";

export const maxDuration = 300;

/** POST /api/projects/:id/research → run one bounded research step. Safe to call repeatedly. */
export async function POST(_req: NextRequest, ctx: RouteContext<"/api/projects/[id]/research">) {
  const { id } = await ctx.params;
  return runStep(id, "research", (project, deadline) => researchStep(project, deadline));
}
