import type { NextRequest } from "next/server";
import { handle, isUuid, json } from "@/lib/api";
import { approveOutlines, deleteOutlines, log, requireProject } from "@/lib/db";

export const maxDuration = 60;

/**
 * POST /api/projects/:id/selection { approve: string[], reject: string[] }
 * Commits the ✓/✗ marks: ticked outlines are approved (stored), crossed ones are permanently
 * deleted. Outlines in neither list are left untouched (still pending).
 */
export async function POST(req: NextRequest, ctx: RouteContext<"/api/projects/[id]/selection">) {
  return handle(async () => {
    const { id } = await ctx.params;
    if (!isUuid(id)) return json({ error: "Invalid project id" }, 400);
    const body = (await req.json().catch(() => ({}))) as { approve?: unknown; reject?: unknown };
    const ids = (v: unknown) => (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === "string" && isUuid(x)))].slice(0, 50) : []);
    const approve = ids(body.approve);
    const reject = ids(body.reject).filter((x) => !approve.includes(x));
    if (!approve.length && !reject.length) return json({ error: "Nothing selected" }, 400);

    const project = await requireProject(id);
    if (project.status !== "ready") return json({ error: "Wait for the agent to finish before saving your selection." }, 409);

    const approved = await approveOutlines(id, approve);
    const deleted = await deleteOutlines(id, reject);
    const parts = [
      approved.length ? `saved ${approved.length} outline${approved.length === 1 ? "" : "s"}` : "",
      deleted.length ? `discarded ${deleted.length} (${deleted.map((o) => `"${o.title}"`).join(", ")})` : "",
    ].filter(Boolean);
    if (parts.length) await log(id, "review", `You ${parts.join(" and ")}`);
    return json({ approved: approved.map((o) => o.id), deleted: deleted.map((o) => o.id) });
  });
}
