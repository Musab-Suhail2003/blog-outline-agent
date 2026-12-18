/**
 * "Disapprove rewrites only that outline": reviseOutline must write to exactly one outline
 * row (by id) and never touch siblings.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const rows = new Map<string, Record<string, unknown>>();
const updateCalls: { id: string; patch: Record<string, unknown> }[] = [];

vi.mock("@/lib/db", () => ({
  HttpError: class HttpError extends Error {
    constructor(public status: number, message: string) {
      super(message);
    }
  },
  requireProject: vi.fn(async () => ({
    id: "p1",
    profile: { businessName: "Lawn Co", oneLiner: "x", offerings: ["lawn"], audience: ["women"], market: "Pakistan", pricePositioning: "mid", toneOfVoice: "warm", differentiators: [], topicsToResearch: ["a", "b"], language: "English" },
    research: null,
    plan: {
      categories: [0, 1, 2].map((c) => ({
        name: `Cat ${c}`,
        whyThisCategory: "w",
        articles: [0, 1, 2].map((a) => ({ title: `T${c * 3 + a}`, targetReader: "r", searchIntent: "informational", primaryKeyword: "k", angle: "a" })),
      })),
    },
    state: {},
  })),
  saveOutlineVersion: vi.fn(async () => {}),
  updateOutline: vi.fn(async (id: string, patch: Record<string, unknown>) => {
    updateCalls.push({ id, patch });
    const row = { ...rows.get(id)!, ...patch };
    rows.set(id, row);
    return row;
  }),
  log: vi.fn(async () => {}),
}));

const newOutline = {
  title: "Lawn for beginners",
  targetReader: "Beginners",
  searchIntent: "informational",
  primaryKeyword: "lawn",
  secondaryKeywords: [],
  estimatedWords: 1200,
  intro: "i",
  sections: Array.from({ length: 5 }, (_, i) => ({ heading: `S${i}`, points: ["a", "b", "c"] })),
  faq: [],
  conclusionCta: "c",
  internalLinkIdeas: [],
};

vi.mock("@/lib/gemini", () => ({
  newUsage: () => ({ inputTokens: 0, outputTokens: 0, calls: 0, searches: 0, byModel: {} }),
  QUALITY_MODEL: "q",
  callJson: vi.fn(async ({ prompt }: { prompt: string }) =>
    prompt.includes("Did the AFTER version") ? { data: { followed: true, missing: "" }, model: "f" } : { data: newOutline, model: "q" },
  ),
}));

import { reviseOutline } from "@/lib/agent/revise";

function makeRow(i: number) {
  return { id: `o${i}`, project_id: "p1", category: "Cat", article_index: i, title: `T${i}`, content: { ...newOutline, title: `T${i}` }, status: "pending", version: 1, review: null, approved_at: null, created_at: "", updated_at: new Date(0).toISOString() };
}

describe("reviseOutline", () => {
  beforeEach(() => {
    rows.clear();
    updateCalls.length = 0;
    for (let i = 0; i < 9; i++) rows.set(`o${i}`, makeRow(i));
  });

  it("updates only the disapproved outline and bumps its version", async () => {
    const before = new Map([...rows].map(([k, v]) => [k, JSON.stringify(v)]));
    const target = rows.get("o4") as ReturnType<typeof makeRow>;
    const updated = await reviseOutline(target as never, "make it more beginner-friendly", Date.now() + 200_000);

    expect(new Set(updateCalls.map((c) => c.id))).toEqual(new Set(["o4"]));
    expect(updated.version).toBe(2);
    expect(updated.status).toBe("pending");
    expect(updated.title).toBe("Lawn for beginners");
    for (const [id, json] of before) if (id !== "o4") expect(JSON.stringify(rows.get(id))).toBe(json);
  });

  it("rejects empty instructions without touching anything", async () => {
    await expect(reviseOutline(rows.get("o1") as never, "   ", Date.now() + 1000)).rejects.toThrow();
    expect(updateCalls).toHaveLength(0);
  });
});
