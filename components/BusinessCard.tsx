"use client";

import { useState } from "react";
import type { ProjectT } from "./types";

export function BusinessCard({ project }: { project: ProjectT }) {
  const [showMore, setShowMore] = useState(false);
  const p = project.profile;
  if (!p) return null;
  const r = project.research;
  const pages = project.explore?.pages ?? [];

  return (
    <section className="rounded-xl border border-line bg-card p-5 shadow-sm">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-lg font-semibold text-ink">{p.businessName}</h2>
        <a href={project.url} target="_blank" rel="noreferrer" className="text-sm text-accent hover:underline">
          {project.domain} ↗
        </a>
      </div>
      <p className="mt-1 text-ink/90">{p.oneLiner}</p>

      <dl className="mt-4 grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
        <Field label="Offerings" value={p.offerings.join(", ")} />
        <Field label="Audience" value={p.audience.join(", ")} />
        <Field label="Market" value={p.market} />
        <Field label="Price positioning" value={p.pricePositioning} />
        {showMore && (
          <>
            <Field label="Tone of voice" value={p.toneOfVoice} />
            <Field label="Differentiators" value={p.differentiators.join(", ") || "—"} />
            <Field label="Language" value={p.language} />
            <Field label="Topics researched" value={p.topicsToResearch.join(" · ")} />
          </>
        )}
      </dl>

      {showMore && pages.length > 0 && (
        <div className="mt-4 text-sm">
          <h3 className="font-medium text-muted">Pages the agent read</h3>
          <ul className="mt-1 space-y-0.5">
            {pages.map((pg) => (
              <li key={pg.url} className="truncate">
                <a href={pg.url} target="_blank" rel="noreferrer" className="text-accent hover:underline">
                  {pg.title || pg.url}
                </a>
                {pg.via === "url_context" && <span className="text-muted"> (read via Gemini URL tool)</span>}
                {pg.via === "failed" && <span className="text-muted"> (couldn&apos;t be read)</span>}
              </li>
            ))}
          </ul>
        </div>
      )}

      {r && showMore && (
        <div className="mt-4 grid gap-4 text-sm sm:grid-cols-2">
          {r.competitors.length > 0 && (
            <div>
              <h3 className="font-medium text-muted">Competitors</h3>
              <ul className="mt-1 space-y-0.5">
                {r.competitors.map((c) => (
                  <li key={c.url + c.name} className="truncate">
                    <a href={c.url} target="_blank" rel="noreferrer" className="text-accent hover:underline">
                      {c.name}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {r.contentGaps.length > 0 && (
            <div>
              <h3 className="font-medium text-muted">Content gaps found</h3>
              <ul className="mt-1 list-disc space-y-0.5 pl-4">
                {r.contentGaps.slice(0, 6).map((g) => (
                  <li key={g}>{g}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      {r && r.sources.length > 0 && (
        <div className="mt-4 text-sm">
          <h3 className="font-medium text-muted">Research sources (visited)</h3>
          <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1">
            {r.sources.slice(0, showMore ? 30 : 6).map((s) => (
              <a key={s.url} href={s.url} target="_blank" rel="noreferrer" className="text-accent hover:underline">
                {s.title || hostOf(s.url)}
              </a>
            ))}
          </div>
        </div>
      )}

      <button onClick={() => setShowMore((v) => !v)} className="mt-4 text-sm font-medium text-accent hover:underline">
        {showMore ? "Show less" : "Show full profile, pages read & research"}
      </button>
    </section>
  );
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs font-medium uppercase tracking-wide text-muted">{label}</dt>
      <dd className="mt-0.5 text-ink">{value || "—"}</dd>
    </div>
  );
}

function hostOf(u: string) {
  try {
    return new URL(u).hostname.replace(/^www\./, "");
  } catch {
    return u;
  }
}
