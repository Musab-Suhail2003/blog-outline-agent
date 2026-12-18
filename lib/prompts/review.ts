import type { Outline, Profile } from "../schemas";
import { json } from "./shared";

export const REVIEW_SYSTEM =
  "You are a demanding content editor. You score outlines honestly on a 1–5 scale. " +
  "5 = excellent and publish-ready, 4 = good, 3 = generic or thin in places, 2 = weak, 1 = unusable. " +
  "Generic points that could apply to any business deserve a 3 or lower on specificity.";

const RUBRIC = `Score each outline 1–5 on:
- specificity: specific to THIS business (its products, materials, services, locations), not generic
- intent: matches the stated search intent and target reader
- depth: concrete, useful points (facts, steps, examples), no filler
- structure: logical flow from hook to CTA, good H2/H3 hierarchy
- originality: offers something competitors' typical content doesn't
- noOverlap: doesn't repeat sibling articles' topics
Give "weakness": ONE line naming the biggest weakness concretely (what to fix).`;

export function reviewBatchPrompt(profile: Profile, items: { articleIndex: number; outline: Outline }[], competitors: string): string {
  return `BUSINESS: ${profile.businessName} — ${profile.oneLiner}. Offerings: ${profile.offerings.join(", ")}. Market: ${profile.market}.
Competitors: ${competitors || "unknown"}

${RUBRIC}

OUTLINES (review all ${items.length}; return one review per articleIndex):
${items.map((i) => `### articleIndex ${i.articleIndex}\n${json(i.outline)}`).join("\n\n")}`;
}

export function reviewSinglePrompt(profile: Profile, outline: Outline, siblings: string): string {
  return `BUSINESS: ${profile.businessName} — ${profile.oneLiner}. Offerings: ${profile.offerings.join(", ")}. Market: ${profile.market}.

${RUBRIC}

SIBLING ARTICLES (for the overlap check):
${siblings}

OUTLINE:
${json(outline)}`;
}
