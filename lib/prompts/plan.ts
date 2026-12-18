import type { Profile, Research } from "../schemas";
import { profileBlock, researchBlock } from "./shared";

export function planPrompt(profile: Profile, research: Research | null): string {
  return `${profileBlock(profile)}

${researchBlock(research)}

Plan this business's blog: exactly 3 categories, each with exactly 3 articles (9 total).

For each category: name, whyThisCategory (one sentence tying it to what they sell or their customers' problems).
For each article: title, targetReader, searchIntent (informational | commercial | transactional), primaryKeyword, angle (what makes this article different/useful).

RULES:
- Categories must map to what the business actually sells or the problems its customers have. No generic categories like "Industry News", "Company Updates" or "Tips & Tricks".
- Titles must be specific and concrete, not clickbait, and must not overlap with each other (no two articles answering the same question).
- At least one article per category should naturally lead the reader toward the business's products or services (commercial or transactional intent).
- Use the research: answer common questions, target content gaps, use keyword ideas as primary keywords where they fit.
- Match the market: local currency, cities, seasons and occasions (e.g. PKR prices, Eid, wedding season, Lahore/Karachi when the business is Pakistani).
- Write titles in the site's main language (${profile.language || "English"}).`;
}
