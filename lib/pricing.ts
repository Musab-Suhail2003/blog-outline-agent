/**
 * Gemini paid-tier prices (USD), from https://ai.google.dev/gemini-api/docs/pricing
 * checked on 18 Dec 2026. On the free tier the real cost is $0 — the UI shows what
 * the same run would cost on the paid tier, which is what a client would pay.
 *
 * Output prices include thinking tokens (Google bills them as output).
 */

type Price = { inputPerM: number; outputPerM: number };

type ModelPricing = {
  /** Ordered list of [effectiveFrom ISO date, price]. The last entry at or before "now" applies. */
  schedule: [string, Price][];
};

export const PRICING: Record<string, ModelPricing> = {
  "gemini-3.8-flash": {
    schedule: [
      ["2026-01-01", { inputPerM: 0.75, outputPerM: 3.75 }],
      ["2027-01-01", { inputPerM: 1.5, outputPerM: 7.5 }], // announced price change
    ],
  },
  "gemini-3.5-flash-lite": { schedule: [["2026-01-01", { inputPerM: 0.3, outputPerM: 2.5 }]] },
  "gemini-3.1-flash-lite": { schedule: [["2026-01-01", { inputPerM: 0.25, outputPerM: 1.5 }]] },
};

/** Grounding with Google Search on Gemini 3+: 5,000 free/month (paid tier), then $14 per 1,000. Not on the free tier. */
export const SEARCH_PRICE_PER_REQUEST = 14 / 1000;

const DEFAULT_PRICE: Price = { inputPerM: 0.75, outputPerM: 3.75 };

export function priceFor(model: string, at = new Date()): Price {
  const p = PRICING[model];
  if (!p) return DEFAULT_PRICE;
  const now = at.toISOString().slice(0, 10);
  let current = p.schedule[0][1];
  for (const [from, price] of p.schedule) if (from <= now) current = price;
  return current;
}

export type UsageByModel = Record<string, { inputTokens: number; outputTokens: number; calls?: number; searches?: number }>;

/** Estimated USD cost of a set of per-model token counts at paid-tier prices. */
export function estimateCost(byModel: UsageByModel, at = new Date()): number {
  let usd = 0;
  for (const [model, u] of Object.entries(byModel)) {
    const p = priceFor(model, at);
    usd += (u.inputTokens / 1e6) * p.inputPerM + (u.outputTokens / 1e6) * p.outputPerM;
    usd += (u.searches ?? 0) * SEARCH_PRICE_PER_REQUEST;
  }
  return usd;
}

export function formatUsd(usd: number): string {
  if (usd === 0) return "$0.00";
  if (usd < 0.01) return `$${usd.toFixed(4)}`;
  return `$${usd.toFixed(3)}`;
}
