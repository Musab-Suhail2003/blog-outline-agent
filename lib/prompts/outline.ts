import type { Outline, PlannedArticle, Profile, Research } from "../schemas";
import { OUTLINE_QUALITY_BAR, json, profileBlock, researchBlock, sitePagesBlock } from "./shared";

export function outlinePrompt(args: {
  profile: Profile;
  research: Research | null;
  category: string;
  article: PlannedArticle;
  siblings: string;
  sitePages: { url: string; title: string }[];
}): string {
  const { profile, research, category, article, siblings, sitePages } = args;
  return `${profileBlock(profile)}

${researchBlock(research)}

${sitePagesBlock(sitePages)}

ARTICLE TO OUTLINE (category: "${category}"):
${json(article)}

OTHER ARTICLES IN THIS BLOG (do NOT overlap with these — leave their topics to them):
${siblings}

Write a detailed content outline for this article.
${OUTLINE_QUALITY_BAR}

Fields: title (keep the planned title unless a small tweak makes it clearly better), targetReader, searchIntent, primaryKeyword,
secondaryKeywords (4–8), estimatedWords (realistic, typically 1200–2200), intro (2–3 sentences describing the hook),
sections (H2 heading + points, optional H3 subsections), faq (3–5 questions with a short hint of the answer),
conclusionCta (how the article ties back to the business), internalLinkIdeas (pages on the client's own site — prefer the real pages listed above).`;
}

export function reviseWithCritiquePrompt(args: {
  profile: Profile;
  research: Research | null;
  outline: Outline;
  critique: string;
  siblings: string;
  sitePages: { url: string; title: string }[];
}): string {
  return `${profileBlock(args.profile)}

${researchBlock(args.research)}

${sitePagesBlock(args.sitePages)}

CURRENT OUTLINE:
${json(args.outline)}

EDITOR'S CRITIQUE (from a quality review):
${args.critique}

OTHER ARTICLES IN THIS BLOG (do not overlap):
${args.siblings}

Rewrite the outline to fix the critique. Keep the same topic and search intent; make it more specific, deeper and more useful.
${OUTLINE_QUALITY_BAR}
Return the same JSON shape.`;
}
