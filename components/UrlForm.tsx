"use client";

import { useState } from "react";
import type { Recent } from "./types";

export function UrlForm({
  onSubmit,
  busy,
  error,
  initialUrl = "",
}: {
  onSubmit: (url: string) => void;
  busy: boolean;
  error: string | null;
  initialUrl?: string;
}) {
  const [url, setUrl] = useState(initialUrl);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (url.trim()) onSubmit(url.trim());
      }}
      className="flex flex-col gap-2 sm:flex-row"
    >
      <label htmlFor="site-url" className="sr-only">
        Business website URL
      </label>
      <input
        id="site-url"
        type="text"
        inputMode="url"
        autoComplete="url"
        placeholder="Paste a business website, e.g. sanasafinaz.com"
        value={url}
        onChange={(e) => setUrl(e.target.value)}
        className="min-w-0 flex-1 rounded-lg border border-line bg-card px-4 py-3 text-base text-ink shadow-sm outline-none placeholder:text-muted focus:border-accent focus:ring-2 focus:ring-accent/20"
      />
      <button
        type="submit"
        disabled={busy || !url.trim()}
        className="rounded-lg bg-ink px-5 py-3 font-medium text-paper shadow-sm transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
      >
        {busy ? "Starting…" : "Generate outlines"}
      </button>
      {error && (
        <p role="alert" className="text-sm text-danger sm:hidden">
          {error}
        </p>
      )}
    </form>
  );
}

const STATUS_LABEL: Record<string, string> = {
  new: "not started",
  exploring: "exploring",
  researching: "researching",
  planning: "planning",
  outlining: "writing",
  reviewing: "reviewing",
  ready: "ready",
  error: "error",
};

export function RecentList({ items, onOpen, activeId }: { items: Recent[]; onOpen: (id: string) => void; activeId: string | null }) {
  if (!items.length) return null;
  return (
    <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
      <span className="text-muted">Recent websites:</span>
      {items.map((p) => (
        <button
          key={p.id}
          onClick={() => onOpen(p.id)}
          className={`rounded-full border px-3 py-1 transition ${
            p.id === activeId ? "border-ink bg-ink text-paper" : "border-line bg-card text-ink hover:border-ink/40"
          }`}
          title={`${p.url} · ${STATUS_LABEL[p.status] ?? p.status}`}
        >
          {p.businessName || p.domain}
          {p.status !== "ready" && <span className="ml-1 opacity-60">· {STATUS_LABEL[p.status] ?? p.status}</span>}
        </button>
      ))}
    </div>
  );
}
