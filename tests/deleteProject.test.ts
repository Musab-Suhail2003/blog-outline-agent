import { beforeEach, describe, expect, it, vi } from "vitest";

const P = "11111111-1111-4111-8111-111111111111";
let exists = true;
let allowed = true;
const deleted: string[] = [];

vi.mock("@/lib/db", () => ({
  HttpError: class extends Error {},
  getProject: vi.fn(async () => (exists ? { id: P, domain: "lawn.pk" } : null)),
  rateLimit: vi.fn(async () => allowed),
  deleteProject: vi.fn(async (id: string) => {
    deleted.push(id);
  }),
}));
vi.mock("@/lib/state", () => ({ projectState: vi.fn() }));

import { DELETE } from "@/app/api/projects/[id]/route";

const call = (id = P) => DELETE(new Request(`http://x/api/projects/${id}`, { method: "DELETE" }) as never, { params: Promise.resolve({ id }) } as never);

describe("DELETE /api/projects/:id", () => {
  beforeEach(() => {
    exists = true;
    allowed = true;
    deleted.length = 0;
  });
  it("deletes the project (outlines and logs cascade in the DB)", async () => {
    const res = await call();
    expect(res.status).toBe(200);
    expect(deleted).toEqual([P]);
  });
  it("is rate-limited", async () => {
    allowed = false;
    expect((await call()).status).toBe(429);
    expect(deleted).toHaveLength(0);
  });
  it("treats an already-deleted project as done and rejects bad ids", async () => {
    exists = false;
    expect((await call()).status).toBe(200);
    expect((await call("nope")).status).toBe(400);
    expect(deleted).toHaveLength(0);
  });
});
