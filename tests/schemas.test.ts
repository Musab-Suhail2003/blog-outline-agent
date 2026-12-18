import { describe, expect, it } from "vitest";
import { averageScore, needsRewrite, OutlineSchema, PlanSchema, ProfileSchema, ExploreDecisionSchema } from "@/lib/schemas";
import { extractJson } from "@/lib/gemini";

const outline = {
  title: "How to Choose Lawn Fabric",
  targetReader: "First-time buyers",
  searchIntent: "informational",
  primaryKeyword: "lawn fabric",
  secondaryKeywords: ["lawn suits"],
  estimatedWords: 1500,
  intro: "Hook.",
  sections: Array.from({ length: 5 }, (_, i) => ({ heading: `H2 ${i}`, points: ["a", "b", "c"] })),
  faq: [{ q: "Q?", a_hint: "A" }],
  conclusionCta: "Shop the lawn collection",
  internalLinkIdeas: ["/collections/lawn"],
};

describe("schemas", () => {
  it("accepts a valid outline", () => {
    expect(OutlineSchema.safeParse(outline).success).toBe(true);
  });
  it("rejects outlines with too few sections or bad intent", () => {
    expect(OutlineSchema.safeParse({ ...outline, sections: outline.sections.slice(0, 2) }).success).toBe(false);
    expect(OutlineSchema.safeParse({ ...outline, searchIntent: "navigational" }).success).toBe(false);
  });
  it("requires exactly 3 categories × 3 articles", () => {
    const art = { title: "t", targetReader: "r", searchIntent: "commercial", primaryKeyword: "k", angle: "a" };
    const cat = { name: "c", whyThisCategory: "w", articles: [art, art, art] };
    expect(PlanSchema.safeParse({ categories: [cat, cat, cat] }).success).toBe(true);
    expect(PlanSchema.safeParse({ categories: [cat, cat] }).success).toBe(false);
    expect(PlanSchema.safeParse({ categories: [cat, cat, { ...cat, articles: [art, art] }] }).success).toBe(false);
  });
  it("profile needs 2-3 research topics", () => {
    const p = { businessName: "b", oneLiner: "o", offerings: ["x"], audience: ["y"], market: "PK", pricePositioning: "mid", toneOfVoice: "warm", differentiators: [], topicsToResearch: ["a"], language: "English" };
    expect(ProfileSchema.safeParse(p).success).toBe(false);
    expect(ProfileSchema.safeParse({ ...p, topicsToResearch: ["a", "b"] }).success).toBe(true);
  });
  it("explore decisions allow a partial profile draft", () => {
    expect(ExploreDecisionSchema.safeParse({ siteIsUsable: true, findings: "f", action: "finish", reason: "r", profileDraft: { businessName: "x" } }).success).toBe(true);
    // The model must always say whether the site is a real business (guards against parked domains).
    expect(ExploreDecisionSchema.safeParse({ findings: "f", action: "finish", reason: "r", profileDraft: {} }).success).toBe(false);
  });
});

describe("review rules", () => {
  const s = (v: number, low = v) => ({ specificity: low, intent: v, depth: v, structure: v, originality: v, noOverlap: v });
  it("rewrites when the average is below 4", () => {
    expect(averageScore(s(3.5))).toBe(3.5);
    expect(needsRewrite(s(3.5))).toBe(true);
  });
  it("rewrites when any criterion is 2 or lower, even with a good average", () => {
    expect(needsRewrite(s(5, 2))).toBe(true);
  });
  it("keeps good outlines", () => {
    expect(needsRewrite(s(4))).toBe(false);
  });
});

describe("extractJson", () => {
  it("handles fenced and chatty replies", () => {
    expect(extractJson('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(extractJson('Sure! {"a":[1,2]} hope that helps')).toEqual({ a: [1, 2] });
  });
});

describe("toGeminiSchema", () => {
  it("removes nested length/number limits but keeps the shape", async () => {
    const { z } = await import("zod");
    const { toGeminiSchema } = await import("@/lib/gemini");
    const raw = z.toJSONSchema(OutlineSchema, { target: "draft-7", io: "input", unrepresentable: "any" });
    const slim = JSON.stringify(toGeminiSchema(raw));
    for (const k of ["minItems", "maxItems", "minimum", "maximum", "$schema"]) expect(slim).not.toContain(`"${k}"`);
    expect(slim).toContain('"sections"');
    expect(slim).toContain('"subsections"');
    expect(slim).toContain('"informational"');
  });
});
