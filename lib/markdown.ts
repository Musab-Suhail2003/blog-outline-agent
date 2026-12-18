import type { Outline } from "./schemas";

/** Render an outline as Markdown (used by "Copy as Markdown"). */
export function outlineToMarkdown(o: Outline, category?: string): string {
  const lines: string[] = [];
  lines.push(`# ${o.title}`, "");
  if (category) lines.push(`**Category:** ${category}  `);
  lines.push(`**Target reader:** ${o.targetReader}  `);
  lines.push(`**Search intent:** ${o.searchIntent}  `);
  lines.push(`**Primary keyword:** ${o.primaryKeyword}  `);
  if (o.secondaryKeywords.length) lines.push(`**Secondary keywords:** ${o.secondaryKeywords.join(", ")}  `);
  lines.push(`**Estimated length:** ~${o.estimatedWords} words`, "");
  lines.push(`## Introduction`, "", o.intro, "");
  for (const s of o.sections) {
    lines.push(`## ${s.heading}`, "");
    for (const p of s.points) lines.push(`- ${p}`);
    for (const sub of s.subsections ?? []) {
      lines.push("", `### ${sub.heading}`, "");
      for (const p of sub.points) lines.push(`- ${p}`);
    }
    lines.push("");
  }
  if (o.faq.length) {
    lines.push(`## FAQ`, "");
    for (const f of o.faq) lines.push(`**${f.q}**  `, `_${f.a_hint}_`, "");
  }
  lines.push(`## Conclusion & CTA`, "", o.conclusionCta, "");
  if (o.internalLinkIdeas.length) {
    lines.push(`## Internal link ideas`, "");
    for (const l of o.internalLinkIdeas) lines.push(`- ${l}`);
    lines.push("");
  }
  return lines.join("\n").trim() + "\n";
}
