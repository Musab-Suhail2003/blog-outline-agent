import type { NextRequest } from "next/server";
import { AGENT_MAX_DURATION, clientIp, handle, isUuid, json } from "@/lib/api";
import { getOutline, rateLimit } from "@/lib/db";
import { reviseOutline } from "@/lib/agent/revise";

export const maxDuration = 300;

/** POST /api/outlines/:id/disapprove { instructions } → rewrite ONLY this outline. */
export async function POST(req: NextRequest, ctx: RouteContext<"/api/outlines/[id]/disapprove">) {
  const deadline = Date.now() + AGENT_MAX_DURATION * 1000 - 25_000;
  return handle(async () => {
    const { id } = await ctx.params;
    if (!isUuid(id)) return json({ error: "Invalid outline id" }, 400);
    const body = (await req.json().catch(() => ({}))) as { instructions?: string };
    const outline = await getOutline(id);
    if (!outline) return json({ error: "Outline not found" }, 404);
    const limit = Number(process.env.RATE_LIMIT_REWRITES_PER_HOUR || 30);
    if (!(await rateLimit(clientIp(req), "rewrite", limit))) {
      return json({ error: `Limit reached: ${limit} rewrites per hour. Try again later.` }, 429);
    }
    const updated = await reviseOutline(outline, body.instructions ?? "", deadline);
    return json({ outline: updated });
  });
}
