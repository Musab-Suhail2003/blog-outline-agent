import type { NextRequest } from "next/server";
import { runStep } from "@/lib/api";
import { reviewStep } from "@/lib/agent/review";

export const maxDuration = 300;

/** POST /api/projects/:id/review → run one bounded review step. Safe to call repeatedly. */
export async function POST(_req: NextRequest, ctx: RouteContext<"/api/projects/[id]/review">) {
  const { id } = await ctx.params;
  return runStep(id, "review", (project, deadline) => reviewStep(project, deadline));
}
