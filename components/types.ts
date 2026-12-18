import type { ProjectStateResponse } from "@/lib/state";

export type State = ProjectStateResponse;
export type OutlineRowT = State["outlines"][number];
export type LogT = State["logs"][number];
export type ProjectT = State["project"];

export type Recent = {
  id: string;
  url: string;
  domain: string;
  status: string;
  businessName: string | null;
  updated_at: string;
};

export const PHASES = [
  { key: "explore", label: "Explore", statuses: ["new", "exploring"] },
  { key: "research", label: "Research", statuses: ["researching"] },
  { key: "plan", label: "Plan", statuses: ["planning"] },
  { key: "outline", label: "Write", statuses: ["outlining"] },
  { key: "review", label: "Review", statuses: ["reviewing"] },
] as const;

export function phaseIndex(status: string): number {
  if (status === "ready") return PHASES.length;
  const i = PHASES.findIndex((p) => (p.statuses as readonly string[]).includes(status));
  return i < 0 ? 0 : i;
}
