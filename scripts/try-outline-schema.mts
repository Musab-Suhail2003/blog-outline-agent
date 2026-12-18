// Manual check that Gemini accepts the outline response schema on each model tier.
// npx tsx --conditions=react-server --env-file=.env scripts/try-outline-schema.mts
import { callJson, newUsage } from "../lib/gemini";
import { OutlineSchema } from "../lib/schemas";
const prompt = "Write a blog content outline for 'How to Choose Unstitched Lawn Fabric for Summer in Pakistan' for an online fabric store. 5-6 H2 sections with 3-5 specific points each, 3 FAQs.";
await Promise.all((["fast", "quality"] as const).map(async (tier) => {
  const usage = newUsage();
  const t0 = Date.now();
  try {
    const { data, model } = await callJson({ schema: OutlineSchema, prompt, usage, tier, deadline: Date.now() + 280_000 });
    console.log(tier, "OK", model, `${Math.round((Date.now() - t0) / 1000)}s`, `${data.sections.length} sections`, `"${data.sections[0].points[0]}"`, JSON.stringify({ in: usage.inputTokens, out: usage.outputTokens }));
  } catch (e) {
    console.log(tier, "FAILED", `${Math.round((Date.now() - t0) / 1000)}s`, (e as Error).message.slice(0, 300));
  }
}));
