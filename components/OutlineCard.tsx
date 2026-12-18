"use client";

import { useState } from "react";
import { outlineToMarkdown } from "@/lib/markdown";
import { CRITERIA, CRITERIA_LABELS } from "@/lib/schemas";
import { api } from "./api";
import { Spinner } from "./AgentLog";
import type { OutlineRowT } from "./types";

const EXAMPLES = ["More beginner-friendly", "Focus on Pakistani customers", "Shorter", "More practical examples"];

export type Mark = "approve" | "reject";

export function OutlineCard({
  row,
  onChange,
  onLogChange,
  mark,
  onMark,
  canMark,
}: {
  row: OutlineRowT;
  onChange: (r: OutlineRowT) => void;
  onLogChange: () => void;
  mark: Mark | null;
  onMark: (m: Mark | null) => void;
  canMark: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const [disapproving, setDisapproving] = useState(false);
  const [instructions, setInstructions] = useState("");
  const [busy, setBusy] = useState<null | "approve" | "rewrite">(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const o = row.content;
  const approved = row.status === "approved";
  const rewriting = busy === "rewrite" || row.status === "rewriting";

  async function setApproved(value: boolean) {
    setBusy("approve");
    setError(null);
    try {
      const { outline } = await api<{ outline: OutlineRowT }>(`/api/outlines/${row.id}/approve`, { approved: value });
      onChange(outline);
      onLogChange();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function submitRewrite() {
    if (!instructions.trim()) return;
    setBusy("rewrite");
    setError(null);
    onChange({ ...row, status: "rewriting" });
    try {
      const { outline } = await api<{ outline: OutlineRowT }>(`/api/outlines/${row.id}/disapprove`, { instructions });
      onChange(outline);
      setDisapproving(false);
      setInstructions("");
      setExpanded(true);
      onLogChange();
    } catch (e) {
      onChange(row);
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(outlineToMarkdown(o, row.category));
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setError("Couldn't copy to the clipboard.");
    }
  }

  const ring = approved
    ? "border-ok/50 ring-1 ring-ok/20"
    : mark === "approve"
      ? "border-ok ring-2 ring-ok/30"
      : mark === "reject"
        ? "border-danger/60 ring-2 ring-danger/20"
        : "border-line";

  return (
    <article
      className={`relative flex flex-col rounded-xl border bg-card p-4 shadow-sm transition ${ring} ${rewriting ? "opacity-70" : ""}`}
      aria-busy={rewriting}
    >
      <div className="flex items-start justify-between gap-3">
        <h3 className={`font-semibold leading-snug ${mark === "reject" ? "text-muted line-through decoration-danger/60" : "text-ink"}`}>{o.title}</h3>
        {approved ? (
          <span className="shrink-0 rounded-full bg-ok/15 px-2 py-0.5 text-xs font-semibold text-ok">Saved</span>
        ) : (
          <div className="-mr-1 -mt-1 flex shrink-0 gap-1" role="group" aria-label="Select or reject this outline">
            <MarkButton
              kind="approve"
              active={mark === "approve"}
              disabled={!canMark || rewriting}
              onClick={() => onMark(mark === "approve" ? null : "approve")}
            />
            <MarkButton
              kind="reject"
              active={mark === "reject"}
              disabled={!canMark || rewriting}
              onClick={() => onMark(mark === "reject" ? null : "reject")}
            />
          </div>
        )}
      </div>

      <div className="mt-2 flex flex-wrap gap-1.5 text-xs">
        <Chip>{o.searchIntent}</Chip>
        <Chip title="Primary keyword">🔑 {o.primaryKeyword}</Chip>
        <Chip>~{o.estimatedWords.toLocaleString()} words</Chip>
        {row.version > 1 && <Chip title="Times this outline has been rewritten">v{row.version}</Chip>}
      </div>

      {row.review && (
        <details className="mt-2 text-xs text-muted">
          <summary className="cursor-pointer select-none">
            Quality check: <span className="font-medium text-ink">{row.review.average.toFixed(1)}/5</span>
            {row.review.rewritten && row.review.before && <> · improved from {row.review.before.average.toFixed(1)}</>}
          </summary>
          <ul className="mt-1 grid grid-cols-2 gap-x-3">
            {CRITERIA.map((c) => (
              <li key={c}>
                {CRITERIA_LABELS[c]}: {row.review!.scores[c]}
              </li>
            ))}
          </ul>
          <p className="mt-1 italic">Note: {row.review.weakness}</p>
        </details>
      )}

      <p className="mt-3 text-sm text-ink/80">{o.intro}</p>

      <button onClick={() => setExpanded((v) => !v)} className="mt-2 self-start text-sm font-medium text-accent hover:underline" aria-expanded={expanded}>
        {expanded ? "Hide outline" : `Show outline (${o.sections.length} sections)`}
      </button>

      {expanded && <OutlineBody row={row} />}

      {error && (
        <p role="alert" className="mt-3 rounded-md bg-danger/10 px-3 py-2 text-sm text-danger">
          {error}
        </p>
      )}

      {rewriting ? (
        <div className="mt-4 flex items-center gap-2 text-sm text-muted">
          <Spinner small /> Rewriting this outline… (the free AI tier can take 1–3 minutes)
        </div>
      ) : disapproving ? (
        <div className="mt-4 space-y-2">
          <label htmlFor={`ins-${row.id}`} className="text-sm font-medium text-ink">
            What should change?
          </label>
          <textarea
            id={`ins-${row.id}`}
            value={instructions}
            onChange={(e) => setInstructions(e.target.value)}
            rows={3}
            maxLength={1000}
            placeholder="e.g. make it more beginner-friendly, add a section on prices in PKR"
            className="w-full rounded-lg border border-line bg-paper px-3 py-2 text-sm text-ink outline-none focus:border-accent focus:ring-2 focus:ring-accent/20"
          />
          <div className="flex flex-wrap gap-1.5">
            {EXAMPLES.map((ex) => (
              <button
                key={ex}
                type="button"
                onClick={() => setInstructions((v) => (v.trim() ? `${v.trim()}. ${ex}` : ex))}
                className="rounded-full border border-line px-2.5 py-1 text-xs text-ink hover:border-ink/40"
              >
                + {ex}
              </button>
            ))}
          </div>
          <div className="flex gap-2">
            <button
              onClick={submitRewrite}
              disabled={!instructions.trim()}
              className="rounded-lg bg-ink px-3.5 py-2 text-sm font-medium text-paper hover:opacity-90 disabled:opacity-50"
            >
              Submit
            </button>
            <button onClick={() => setDisapproving(false)} className="rounded-lg px-3.5 py-2 text-sm text-muted hover:text-ink">
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-line pt-3">
          {approved ? (
            <button onClick={() => setApproved(false)} disabled={!!busy} className="text-sm text-muted underline-offset-2 hover:text-ink hover:underline">
              {busy === "approve" ? "Undoing…" : "Undo"}
            </button>
          ) : (
            <button
              onClick={() => setDisapproving(true)}
              disabled={!!busy}
              title="Disapprove and tell the agent what to change; only this outline is rewritten"
              className="rounded-lg border border-line px-3.5 py-2 text-sm font-medium text-ink hover:border-ink/40 disabled:opacity-50"
            >
              Request changes
            </button>
          )}
          <button onClick={copy} className="ml-auto text-sm text-muted hover:text-ink">
            {copied ? "Copied ✓" : "Copy as Markdown"}
          </button>
        </div>
      )}
    </article>
  );
}

function MarkButton({ kind, active, disabled, onClick }: { kind: Mark; active: boolean; disabled: boolean; onClick: () => void }) {
  const approve = kind === "approve";
  const label = approve ? (active ? "Selected — click to unselect" : "Select (keep)") : active ? "Rejected — click to undo" : "Reject (discard)";
  const activeCls = approve ? "border-ok bg-ok text-paper" : "border-danger bg-danger text-paper";
  const idleCls = approve ? "border-line text-muted hover:border-ok hover:text-ok" : "border-line text-muted hover:border-danger hover:text-danger";
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-pressed={active}
      aria-label={label}
      title={label}
      className={`grid h-8 w-8 place-items-center rounded-full border text-base font-bold leading-none transition disabled:cursor-not-allowed disabled:opacity-40 ${active ? activeCls : idleCls}`}
    >
      {approve ? "✓" : "✕"}
    </button>
  );
}

function Chip({ children, title }: { children: React.ReactNode; title?: string }) {
  return (
    <span title={title} className="rounded-md bg-line/60 px-2 py-0.5 text-ink/80">
      {children}
    </span>
  );
}

function OutlineBody({ row }: { row: OutlineRowT }) {
  const o = row.content;
  return (
    <div className="mt-3 space-y-3 border-t border-line pt-3 text-sm">
      <p className="text-xs text-muted">
        For: {o.targetReader}
        {o.secondaryKeywords.length > 0 && <> · Also targets: {o.secondaryKeywords.join(", ")}</>}
      </p>
      {o.sections.map((s, i) => (
        <div key={i}>
          <h4 className="font-semibold text-ink">
            <span className="mr-1 text-xs font-medium text-muted">H2</span>
            {s.heading}
          </h4>
          <ul className="mt-1 list-disc space-y-0.5 pl-5 text-ink/90">
            {s.points.map((p, j) => (
              <li key={j}>{p}</li>
            ))}
          </ul>
          {s.subsections?.map((sub, k) => (
            <div key={k} className="ml-4 mt-2">
              <h5 className="font-medium text-ink">
                <span className="mr-1 text-xs text-muted">H3</span>
                {sub.heading}
              </h5>
              <ul className="mt-0.5 list-[circle] space-y-0.5 pl-5 text-ink/90">
                {sub.points.map((p, j) => (
                  <li key={j}>{p}</li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      ))}
      {o.faq.length > 0 && (
        <div>
          <h4 className="font-semibold text-ink">FAQ</h4>
          <ul className="mt-1 space-y-1.5">
            {o.faq.map((f, i) => (
              <li key={i}>
                <span className="font-medium text-ink">{f.q}</span>
                <span className="block text-muted">{f.a_hint}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div>
        <h4 className="font-semibold text-ink">Conclusion & CTA</h4>
        <p className="mt-0.5 text-ink/90">{o.conclusionCta}</p>
      </div>
      {o.internalLinkIdeas.length > 0 && (
        <div>
          <h4 className="font-semibold text-ink">Internal link ideas</h4>
          <ul className="mt-1 list-disc space-y-0.5 pl-5 text-ink/90">
            {o.internalLinkIdeas.map((l, i) => (
              <li key={i} className="break-words">
                {l}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
