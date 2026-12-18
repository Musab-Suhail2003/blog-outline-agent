"use client";

import { useEffect, useRef, useState } from "react";
import { formatUsd } from "@/lib/pricing";
import { PHASES, phaseIndex, type LogT, type Recent, type State } from "./types";
import { HistoryList } from "./UrlForm";

export type SectionKey = "log" | "history";

type SidebarProps = {
  state: State | null;          // null on the start screen (no website open yet)
  running: boolean;
  open: boolean;                // whole panel open, or collapsed to the icon bar
  onToggle: () => void;
  recent: Recent[];             // the history list
  activeId: string | null;      // highlights the open website in History
  onOpen: (id: string) => void;
  sections: Record<SectionKey, boolean>;                         // { log: true, history: false }
  onToggleSection: (key: SectionKey, forceOpen?: boolean) => void;
};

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

/** Width of the desktop log panel when open / collapsed (also used to pad the main content). */
export const LOG_PANEL_OPEN = "360px";
export const LOG_PANEL_CLOSED = "52px";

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

/** Desktop: a panel fixed to the right edge of the screen that collapses to a slim rail. */
export function AgentLogSidebar({state, running, open, onToggle, recent, activeId, onOpen, sections, onToggleSection}: SidebarProps) {
  const steps = state?.logs.length ?? 0;
  const hasError = state?.logs.at(-1)?.phase === "error";

  if (!open) {
    return (
      <aside
        className="fixed inset-y-0 right-0 z-30 hidden border-l border-line bg-card lg:block"
        style={{ width: LOG_PANEL_CLOSED }}
        aria-label="Agent log and history (collapsed)"
      >
        <button
          onClick={onToggle}
          className="flex h-full w-full flex-col items-center gap-3 pt-6 text-muted hover:bg-line/30 hover:text-ink"
          aria-expanded={false}
          title="Show agent log & history"
        >
          <span aria-hidden className="text-lg leading-none">‹</span>
          {running ? <Spinner small /> : <span className={`h-2 w-2 rounded-full ${hasError ? "bg-danger" : state?.project.status === "ready" ? "bg-ok" : "bg-line"}`} />}
          <span className="rounded-full bg-line/70 px-1.5 py-0.5 text-[11px] font-semibold tabular-nums text-ink">{steps}</span>
          <span className="text-xs font-semibold uppercase tracking-widest [writing-mode:vertical-rl]">Agent log &amp; History</span>
        </button>
      </aside>
    );
  }

  return (
  <aside className="fixed inset-y-0 right-0 z-30 hidden flex-col border-l border-line bg-card lg:flex" style={{ width: LOG_PANEL_OPEN }}>
    <div className="flex h-10 shrink-0 items-center justify-between px-3 text-xs font-semibold uppercase tracking-wider text-muted">
      Panel
      <button onClick={onToggle} className="rounded px-1.5 hover:bg-line/40 hover:text-ink">›</button>
    </div>

    <SidebarSection title="Agent log" open={sections.log} onToggle={() => onToggleSection("log")}
      badge={running ? <Spinner small /> : <span className="font-normal normal-case">{state?.logs.length ?? 0}</span>}>
      {state ? (
        <>
          <LogList logs={state.logs} className="min-h-0 flex-1" />
          <LogFooter state={state} running={running} />
        </>
      ) : (
        <p className="px-4 py-3 text-sm text-muted">Open a website to see the agent&apos;s steps.</p>
      )}
    </SidebarSection>

    <SidebarSection title="History" open={sections.history} onToggle={() => onToggleSection("history")}
      badge={<span className="font-normal normal-case">{recent.length}</span>}>
      <HistoryList items={recent} onOpen={onOpen} activeId={activeId} />
    </SidebarSection>
  </aside>
  );
}

/** Mobile / tablet: inline and collapsed by default, showing the latest step. */
export function AgentLogInline({ state, running }: { state: State; running: boolean }) {
  const [open, setOpen] = useState(false);
  const last = state.logs.at(-1);
  return (
    <section className="rounded-xl border border-line bg-card shadow-sm lg:hidden">
      <button onClick={() => setOpen((o) => !o)} className="flex w-full items-start justify-between gap-3 px-4 py-3 text-left" aria-expanded={open}>
        <span className="min-w-0">
          <span className="flex items-center gap-2 font-semibold text-ink">
            Agent log
            {running && <Spinner small />}
            <span className="text-sm font-normal text-muted">{state.logs.length} steps</span>
          </span>
          {!open && last && <span className={`mt-0.5 block truncate text-sm ${last.phase === "error" ? "text-danger" : "text-muted"}`}>{last.message}</span>}
        </span>
        <span className="shrink-0 text-sm text-muted">{open ? "Hide" : "Show"}</span>
      </button>
      {open && (
        <>
          <LogList logs={state.logs} className="max-h-[24rem] border-t border-line" />
          <LogFooter state={state} running={running} />
        </>
      )}
    </section>
  );
}

function LogList({ logs, className = "" }: { logs: LogT[]; className?: string }) {
  const ref = useRef<HTMLOListElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [logs.length]);
  return (
    <ol ref={ref} className={`space-y-2.5 overflow-y-auto px-4 py-3 text-[13px] ${className}`}>
      {logs.length === 0 && <li className="text-muted">Waiting for the agent to start…</li>}
      {logs.map((l, i) => (
        <LogLine key={l.id} n={i + 1} log={l} />
      ))}
    </ol>
  );
}

function LogFooter({ state, running }: { state: State; running: boolean }) {
  const { cost } = state;
  const tokens = cost.inputTokens + cost.outputTokens;
  return (
    <footer className="border-t border-line px-4 py-2.5 text-xs text-muted">
      {state.project.status === "ready" ? "Done · " : running ? "Running · " : ""}
      {cost.aiCalls} AI calls · ~{tokens.toLocaleString()} tokens · est. cost {formatUsd(cost.estRunCostUsd)}
      <span className="block opacity-80">
        Paid-tier estimate; free tier is $0.{cost.reviseCount > 0 && ` Rewrites so far: ${cost.reviseCount} (${formatUsd(cost.estReviseCostUsd)}).`}
      </span>
    </footer>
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


export function SidebarSection({ title, open, onToggle, badge, children }: {
  title: string; open: boolean; onToggle: () => void; badge?: React.ReactNode; children: React.ReactNode;
}) {
  return (
    <section className={`flex min-h-0 flex-col border-b border-line ${open ? "flex-1" : "flex-none"}`}>
      <button onClick={onToggle} aria-expanded={open}
        className="flex h-9 shrink-0 items-center gap-1.5 px-3 text-[11px] font-semibold uppercase tracking-wider text-muted hover:text-ink">
        <span className={`transition-transform ${open ? "rotate-90" : ""}`}>›</span>
        {title}
        {badge}
      </button>
      {open && <div className="flex min-h-0 flex-1 flex-col">{children}</div>}
    </section>
  );
}
