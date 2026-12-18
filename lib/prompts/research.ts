import type { Profile } from "../schemas";
import type { ResearchTopicResult } from "../db";
import { json } from "./shared";

export const RESEARCH_SYSTEM =
  "You are an SEO and competitor researcher with deep knowledge of e-commerce and local businesses worldwide. " +
  "You only name competitors you are confident really exist, with their real homepage URLs.";

export function topicResearchPrompt(profile: Profile, topic: string): string {
  return `BUSINESS: ${profile.businessName} — ${profile.oneLiner}
Offerings: ${profile.offerings.join(", ")}
Audience: ${profile.audience.join(", ")}
Market: ${profile.market}

TOPIC TO RESEARCH: "${topic}"

From your knowledge of this market, report:
- searchQuery: the exact query a customer would type for this topic in this market
- competitors: up to 5 REAL businesses or publishers that compete for this topic in ${profile.market || "this market"} (prefer ones that run a blog or guides). Give name, real homepage URL, and whatTheyPublish (the kind of content they put out)
- rankingContent: what kinds of pages/articles typically rank for this query (guides, listicles, product pages, comparisons...)
- commonQuestions: questions real customers ask about this topic (People-Also-Ask style)
- contentGaps: angles that existing content covers poorly, which this business could own
- keywordIdeas: related search phrases (long-tail, local terms)
Be specific to the market (local cities, seasons, currency, local terms).`;
}

export function groundedTopicPrompt(profile: Profile, topic: string): string {
  return `Search Google for "${topic}" as a customer in ${profile.market || "this market"} would.
Business context: ${profile.businessName} — ${profile.oneLiner}.
Report: what ranks for this topic, which competitor sites/blogs appear (names + URLs), the common questions people ask, and content gaps this business could fill. Be concrete.`;
}

export function structureGroundedPrompt(profile: Profile, topic: string, text: string): string {
  return `Turn these live Google search findings about "${topic}" (market: ${profile.market}) into the JSON shape requested.
Only include competitors and URLs that appear in the findings.

FINDINGS:
${text.slice(0, 8000)}`;
}

export function synthesisPrompt(profile: Profile, topics: ResearchTopicResult[]): string {
  const compact = topics.map((t) => ({
    query: t.query,
    competitors: t.competitors.map((c) => ({
      name: c.name,
      url: c.url,
      siteReachable: c.verified,
      theirBlogArticles: c.blogTopics.slice(0, 12),
      whatTheyPublish: c.whatTheyPublish,
    })),
    rankingContent: t.rankingContent,
    commonQuestions: t.commonQuestions,
    contentGaps: t.contentGaps,
    keywordIdeas: t.keywordIdeas,
  }));
  return `BUSINESS: ${profile.businessName} — ${profile.oneLiner} (market: ${profile.market})

RESEARCH PER TOPIC. "theirBlogArticles" are REAL article titles fetched from competitor blogs; trust them over assumptions.
${json(compact)}

Synthesize one research summary:
- competitors: the most relevant (prefer reachable sites), deduplicated, name + homepage URL
- commonQuestions: the 8–12 most useful customer questions, deduplicated
- contentGaps: 4–8 specific gaps — topics competitors' real blog articles DON'T cover well that this business is well placed to own
- keywordIdeas: 10–15 keyword phrases
- sources: leave as an empty array (the app fills real sources)`;
}
