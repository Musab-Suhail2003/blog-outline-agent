import type { NextRequest } from "next/server";
import { runStep } from "@/lib/api";
import { exploreStep } from "@/lib/agent/explore";

export const maxDuration = 300;

/** POST /api/projects/:id/explore → run one bounded explore step. Safe to call repeatedly. */
export async function POST(_req: NextRequest, ctx: RouteContext<"/api/projects/[id]/explore">) {
  const { id } = await ctx.params;
  return runStep(id, "explore", (project, deadline) => exploreStep(project, deadline));
}
