/** "Save selection": ticked → approved, crossed → deleted, everything else untouched. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const calls: { approve?: string[]; reject?: string[] } = {};
let status = "ready";

vi.mock("@/lib/db", () => ({
  HttpError: class extends Error {},
  requireProject: vi.fn(async () => ({ id: P, status })),
  approveOutlines: vi.fn(async (_p: string, ids: string[]) => {
    calls.approve = ids;
    return ids.map((id) => ({ id, title: id }));
  }),
  deleteOutlines: vi.fn(async (_p: string, ids: string[]) => {
    calls.reject = ids;
    return ids.map((id) => ({ id, title: id }));
  }),
  log: vi.fn(async () => {}),
}));

const P = "11111111-1111-4111-8111-111111111111";
const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

import { POST } from "@/app/api/projects/[id]/selection/route";

function call(body: unknown) {
  const req = new Request(`http://x/api/projects/${P}/selection`, { method: "POST", body: JSON.stringify(body) });
  return POST(req as never, { params: Promise.resolve({ id: P }) } as never);
}

describe("POST /api/projects/:id/selection", () => {
  beforeEach(() => {
    delete calls.approve;
    delete calls.reject;
    status = "ready";
  });

  it("approves ticked and deletes crossed outlines only", async () => {
    const res = await call({ approve: [A], reject: [B] });
    expect(res.status).toBe(200);
    expect(calls.approve).toEqual([A]);
    expect(calls.reject).toEqual([B]);
  });

  it("never deletes an outline that is also ticked, and ignores junk ids", async () => {
    await call({ approve: [A], reject: [A, B, "not-a-uuid", 42] });
    expect(calls.reject).toEqual([B]);
  });

  it("refuses while the agent is still running", async () => {
    status = "reviewing";
    const res = await call({ approve: [A] });
    expect(res.status).toBe(409);
    expect(calls.approve).toBeUndefined();
  });

  it("rejects an empty selection", async () => {
    expect((await call({})).status).toBe(400);
  });
});
