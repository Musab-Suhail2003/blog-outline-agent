"use client";

import { useEffect, useRef, useState } from "react";
import { formatUsd } from "@/lib/pricing";
import { PHASES, phaseIndex, type LogT, type State } from "./types";

const PHASE_TAG: Record<string, string> = {
  start: "Start",
  explore: "Explore",
  research: "Research",
  plan: "Plan",
  outline: "Write",
  review: "Review",
  revise: "Rewrite",
  error: "Error",
};

export function PhaseProgress({ status, running }: { status: string; running: boolean }) {
  const current = phaseIndex(status);
  return (
    <ol className="flex flex-wrap items-center gap-x-1 gap-y-2 text-xs sm:text-sm" aria-label="Progress">
      {PHASES.map((p, i) => {
        const done = i < current;
        const active = i === current && status !== "ready";
        return (
          <li key={p.key} className="flex items-center gap-1">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 font-medium ${
                done ? "bg-ok/15 text-ok" : active ? "bg-accent/15 text-accent" : "bg-line/60 text-muted"
              }`}
              aria-current={active ? "step" : undefined}
            >
              {done ? "✓" : active && running ? <Spinner small /> : <span className="tabular-nums">{i + 1}</span>}
              {p.label}
            </span>
            {i < PHASES.length - 1 && <span className="text-muted">→</span>}
          </li>
        );
      })}
    </ol>
  );
}

export function Spinner({ small }: { small?: boolean }) {
  return (
    <span
      className={`inline-block animate-spin rounded-full border-2 border-current border-r-transparent ${small ? "h-3 w-3" : "h-4 w-4"}`}
      role="status"
      aria-label="Working"
    />
  );
}

export function AgentLog({ state, running }: { state: State; running: boolean }) {
  const [open, setOpen] = useState(true);
  const listRef = useRef<HTMLOListElement>(null);
  const logs = state.logs;
  const ready = state.project.status === "ready";

  useEffect(() => {
    const el = listRef.current;
    if (el && open) el.scrollTop = el.scrollHeight;
  }, [logs.length, open]);

  const { cost } = state;
  const tokens = cost.inputTokens + cost.outputTokens;

  return (
    <section className="rounded-xl border border-line bg-card shadow-sm">
      <button
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left"
        aria-expanded={open}
      >
        <span className="flex items-center gap-2 font-semibold text-ink">
          Agent log
          {running && <Spinner small />}
          <span className="text-sm font-normal text-muted">{logs.length} steps</span>
        </span>
        <span className="text-sm text-muted">{open ? "Hide" : "Show"}</span>
      </button>
      {open && (
        <>
          <ol ref={listRef} className="max-h-[28rem] space-y-2 overflow-y-auto border-t border-line px-4 py-3 text-sm lg:max-h-[calc(100vh-16rem)]">
            {logs.length === 0 && <li className="text-muted">Waiting for the agent to start…</li>}
            {logs.map((l, i) => (
              <LogLine key={l.id} n={i + 1} log={l} />
            ))}
          </ol>
          <footer className="border-t border-line px-4 py-2.5 text-xs text-muted">
            {ready ? "Done · " : running ? "Running · " : ""}
            {cost.aiCalls} AI calls · ~{tokens.toLocaleString()} tokens · est. cost {formatUsd(cost.estRunCostUsd)}
            <span className="block opacity-80">
              Paid-tier estimate; free tier is $0.{cost.reviseCount > 0 && ` Rewrites so far: ${cost.reviseCount} (${formatUsd(cost.estReviseCostUsd)}).`}
            </span>
          </footer>
        </>
      )}
    </section>
  );
}

function LogLine({ n, log }: { n: number; log: LogT }) {
  const isError = log.phase === "error";
  return (
    <li className={`flex gap-2.5 leading-snug ${isError ? "text-danger" : "text-ink"}`}>
      <span className="w-5 shrink-0 pt-px text-right text-xs tabular-nums text-muted">{n}</span>
      <span className="min-w-0">
        <span
          className={`mr-1.5 inline-block rounded px-1.5 py-px text-[10px] font-semibold uppercase tracking-wide ${
            isError ? "bg-danger/10 text-danger" : "bg-line/70 text-muted"
          }`}
        >
          {PHASE_TAG[log.phase] ?? log.phase}
        </span>
        <span className="break-words">{log.message}</span>
      </span>
    </li>
  );
}
