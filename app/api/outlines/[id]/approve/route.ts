import type { NextRequest } from "next/server";
import { handle, isUuid, json } from "@/lib/api";
import { getOutline, log, updateOutline } from "@/lib/db";

export const maxDuration = 60;

/** POST /api/outlines/:id/approve { approved?: boolean } → save (approved) or undo back to pending. */
export async function POST(req: NextRequest, ctx: RouteContext<"/api/outlines/[id]/approve">) {
  return handle(async () => {
    const { id } = await ctx.params;
    if (!isUuid(id)) return json({ error: "Invalid outline id" }, 400);
    const body = (await req.json().catch(() => ({}))) as { approved?: boolean };
    const approve = body.approved !== false;
    const outline = await getOutline(id);
    if (!outline) return json({ error: "Outline not found" }, 404);
    if (outline.status === "rewriting") return json({ error: "Wait for the rewrite to finish" }, 409);
    const updated = await updateOutline(id, approve ? { status: "approved", approved_at: new Date().toISOString() } : { status: "pending", approved_at: null });
    await log(outline.project_id, "review", approve ? `You approved "${outline.title}" — saved` : `You moved "${outline.title}" back to pending`);
    return json({ outline: updated });
  });
}
