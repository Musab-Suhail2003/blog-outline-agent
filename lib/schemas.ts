/**
 * Zod schemas for every AI response and stored JSON blob.
 * Kept free of server-only imports so the UI can share the inferred types.
 */
import { z } from "zod";

const str = z.string();
const strList = (min = 0, max = 20) => z.array(z.string()).min(min).max(max);

// ---------------------------------------------------------------- profile

export const ProfileSchema = z.object({
  businessName: str,
  oneLiner: str.describe("One sentence: what the business does and for whom"),
  offerings: strList(1, 15).describe("Concrete products/services, using the site's own names"),
  audience: strList(1, 8),
  market: str.describe("Location / market served, e.g. 'Pakistan (ships worldwide)'"),
  pricePositioning: str,
  toneOfVoice: str,
  differentiators: strList(0, 8),
  topicsToResearch: strList(2, 3).describe("2-3 search topics in the business's market"),
  language: str.describe("Main language of the site, e.g. 'English'"),
});
export type Profile = z.infer<typeof ProfileSchema>;

export const ProfileDraftSchema = ProfileSchema.partial();

export const ExploreDecisionSchema = z.object({
  siteIsUsable: z.boolean().describe("false if this is a parked/for-sale domain, placeholder, error page or has no real business content"),
  unusableReason: str.optional().describe("When siteIsUsable is false: short plain-English reason"),
  findings: str.describe("What the page just read taught us, one or two plain-English sentences"),
  action: z.enum(["read_page", "finish"]),
  url: str.optional().describe("Required when action is read_page: one URL from the candidate list"),
  reason: str.describe("Short plain-English reason for the next action"),
  profileDraft: ProfileDraftSchema,
});
export type ExploreDecision = z.infer<typeof ExploreDecisionSchema>;

// ---------------------------------------------------------------- research

export const Source = z.object({ title: str, url: str });
export type Source = z.infer<typeof Source>;

export const TopicResearchSchema = z.object({
  searchQuery: str.describe("The query a customer would type"),
  competitors: z
    .array(z.object({ name: str, url: str.describe("Homepage URL"), whatTheyPublish: str }))
    .max(6),
  rankingContent: strList(0, 8).describe("What kinds of pages/articles tend to rank for this topic"),
  commonQuestions: strList(0, 10),
  contentGaps: strList(0, 8),
  keywordIdeas: strList(0, 12),
});
export type TopicResearch = z.infer<typeof TopicResearchSchema>;

export const ResearchSchema = z.object({
  competitors: z.array(z.object({ name: str, url: str })).max(10),
  commonQuestions: strList(0, 15),
  contentGaps: strList(0, 10),
  keywordIdeas: strList(0, 20),
  sources: z.array(Source).max(30),
});
export type Research = z.infer<typeof ResearchSchema>;

// ---------------------------------------------------------------- plan

export const SearchIntent = z.enum(["informational", "commercial", "transactional"]);

export const PlannedArticle = z.object({
  title: str,
  targetReader: str,
  searchIntent: SearchIntent,
  primaryKeyword: str,
  angle: str,
});
export type PlannedArticle = z.infer<typeof PlannedArticle>;

export const PlanSchema = z.object({
  categories: z
    .array(
      z.object({
        name: str,
        whyThisCategory: str,
        articles: z.array(PlannedArticle).length(3),
      }),
    )
    .length(3),
});
export type Plan = z.infer<typeof PlanSchema>;

// ---------------------------------------------------------------- outline

export const OutlineSchema = z.object({
  title: str,
  targetReader: str,
  searchIntent: SearchIntent,
  primaryKeyword: str,
  secondaryKeywords: strList(0, 10),
  estimatedWords: z.number().int().min(300).max(5000),
  intro: str.describe("2-3 sentence description of the hook"),
  sections: z
    .array(
      z.object({
        heading: str.describe("H2 text"),
        points: strList(2, 6),
        subsections: z
          .array(z.object({ heading: str.describe("H3 text"), points: strList(1, 5) }))
          .max(4)
          .optional(),
      }),
    )
    .min(4)
    .max(9),
  faq: z.array(z.object({ q: str, a_hint: str })).max(8),
  conclusionCta: str.describe("How the article ties back to the business"),
  internalLinkIdeas: strList(0, 8),
});
export type Outline = z.infer<typeof OutlineSchema>;

// ---------------------------------------------------------------- review

export const CRITERIA = ["specificity", "intent", "depth", "structure", "originality", "noOverlap"] as const;
export const CRITERIA_LABELS: Record<(typeof CRITERIA)[number], string> = {
  specificity: "Specific to this business",
  intent: "Matches search intent",
  depth: "Depth / usefulness",
  structure: "Structure / flow",
  originality: "Original vs. competitors",
  noOverlap: "No overlap with siblings",
};

const score = z.number().min(1).max(5);
export const ScoresSchema = z.object({
  specificity: score,
  intent: score,
  depth: score,
  structure: score,
  originality: score,
  noOverlap: score,
});
export type Scores = z.infer<typeof ScoresSchema>;

export const ReviewItemSchema = z.object({
  articleIndex: z.number().int().min(0).max(8),
  scores: ScoresSchema,
  weakness: str.describe("One line: the biggest weakness"),
});

export const ReviewBatchSchema = z.object({ reviews: z.array(ReviewItemSchema).min(1).max(9) });

export const SingleReviewSchema = z.object({ scores: ScoresSchema, weakness: str });

/** Stored on outlines.review */
export type OutlineReview = {
  scores: Scores;
  average: number;
  weakness: string;
  needsRewrite: boolean;
  rewritten?: boolean;
  before?: { average: number; weakness: string };
};

export const InstructionCheckSchema = z.object({
  followed: z.boolean(),
  missing: str.describe("What part of the instructions was not followed; empty if followed"),
});

export function averageScore(s: Scores): number {
  const vals = CRITERIA.map((c) => s[c]);
  return Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 10) / 10;
}

/** Spec: rewrite when the average is below 4, or any criterion is 2 or lower. */
export function needsRewrite(s: Scores): boolean {
  return averageScore(s) < 4 || CRITERIA.some((c) => s[c] <= 2);
}
