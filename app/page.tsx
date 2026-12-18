"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "@/components/api";
import { AgentLog, PhaseProgress, Spinner } from "@/components/AgentLog";
import { BusinessCard } from "@/components/BusinessCard";
import { OutlineCard } from "@/components/OutlineCard";
import { RecentList, UrlForm } from "@/components/UrlForm";
import { useProjectRun } from "@/components/useProjectRun";
import type { OutlineRowT, Recent } from "@/components/types";

const LS_KEY = "boa:lastProject";

function readLastProject(): string | null {
  try {
    return new URLSearchParams(window.location.search).get("p") || localStorage.getItem(LS_KEY);
  } catch {
    return null;
  }
}

function rememberProject(id: string | null) {
  try {
    const url = new URL(window.location.href);
    if (id) {
      url.searchParams.set("p", id);
      localStorage.setItem(LS_KEY, id);
    } else {
      url.searchParams.delete("p");
      localStorage.removeItem(LS_KEY);
    }
    window.history.replaceState(null, "", url);
  } catch {
    /* storage can be unavailable; the app still works */
  }
}

export default function Home() {
  const [projectId, setProjectId] = useState<string | null>(null);
  const [recent, setRecent] = useState<Recent[]>([]);
  const [creating, setCreating] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [tab, setTab] = useState<"all" | "saved">("all");
  const [autoRunFor, setAutoRunFor] = useState<string | null>(null);
  const { state, running, runError, loadError, run, refresh, patchOutline } = useProjectRun(projectId);

  const loadRecent = useCallback(async () => {
    try {
      const { projects } = await api<{ projects: Recent[] }>("/api/projects");
      setRecent(projects);
    } catch {
      /* recent list is optional */
    }
  }, []);

  useEffect(() => {
    const last = readLastProject();
    if (last) {
      // Browser-only storage can't be read during server render, so restore it after mount.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setProjectId(last);
      setAutoRunFor(last); // a reload mid-run resumes from the last finished step
    }
    void loadRecent();
  }, [loadRecent]);

  // Auto-start / auto-resume once the project's state has loaded (unless it stopped on an error).
  useEffect(() => {
    if (!state || !autoRunFor || state.project.id !== autoRunFor || running) return;
    // Starting the run is the point of this effect (resume after load), not derived state.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setAutoRunFor(null);
    if (state.project.status !== "ready" && !state.project.error) void run();
  }, [state, autoRunFor, running, run]);

  useEffect(() => {
    // Refresh the "Recent websites" list from the server when a run finishes.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (state?.project.status === "ready") void loadRecent();
  }, [state?.project.status, loadRecent]);

  function openProject(id: string, autoRun = true) {
    setFormError(null);
    setTab("all");
    setProjectId(id);
    rememberProject(id);
    if (autoRun) setAutoRunFor(id);
  }

  async function submitUrl(url: string) {
    setCreating(true);
    setFormError(null);
    try {
      const { project } = await api<{ project: { id: string } }>("/api/projects", { url });
      openProject(project.id);
      void loadRecent();
    } catch (e) {
      setFormError((e as Error).message);
    } finally {
      setCreating(false);
    }
  }

  const outlines = state?.outlines ?? [];
  const savedCount = outlines.filter((o) => o.status === "approved").length;
  const grouped = useMemo(() => groupOutlines(state, tab), [state, tab]);
  const project = state?.project;
  const error = runError || project?.error || loadError;

  async function regenerate() {
    if (!projectId) return;
    if (!window.confirm("Rewrite all outlines that aren't approved? Approved outlines are kept.")) return;
    try {
      await api(`/api/projects/${projectId}/regenerate`, {});
      void run();
    } catch (e) {
      setFormError((e as Error).message);
    }
  }

  return (
    <main className="mx-auto w-full max-w-6xl px-4 pb-24 pt-8 sm:px-6 sm:pt-12">
      <header className="mb-6">
        <h1 className="text-2xl font-semibold tracking-tight text-ink sm:text-3xl">Blog Outline Agent</h1>
        <p className="mt-1 max-w-2xl text-muted">
          Paste a business website. An AI agent reads the site, researches competitors, plans 3 blog categories with 3 articles each, writes and
          self-reviews an outline for every article. Approve the ones you like, or tell it what to change.
        </p>
      </header>

      <UrlForm onSubmit={submitUrl} busy={creating} error={formError} />
      {formError && (
        <p role="alert" className="mt-2 hidden text-sm text-danger sm:block">
          {formError}
        </p>
      )}
      <RecentList items={recent} onOpen={(id) => openProject(id)} activeId={projectId} />

      {projectId && !state && !loadError && (
        <div className="mt-10 flex items-center gap-2 text-muted">
          <Spinner /> Loading…
        </div>
      )}
      {projectId && loadError && !state && (
        <div className="mt-8 rounded-lg bg-danger/10 px-4 py-3 text-sm text-danger">
          {loadError}{" "}
          <button className="underline" onClick={() => openProject(projectId, false)}>
            Try again
          </button>
        </div>
      )}

      {state && project && (
        <div className="mt-8 grid gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
          <div className="order-2 min-w-0 space-y-6 lg:order-1">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <PhaseProgress status={project.status} running={running} />
              {!running && project.status !== "ready" && (
                <button onClick={() => void run()} className="rounded-lg bg-accent px-3.5 py-2 text-sm font-medium text-paper hover:opacity-90">
                  {project.status === "new" ? "Start" : "Resume"}
                </button>
              )}
            </div>

            {error && !running && (
              <div role="alert" className="rounded-lg border border-danger/30 bg-danger/10 px-4 py-3 text-sm text-danger">
                <strong className="font-semibold">Stopped:</strong> {error}{" "}
                {project.status !== "ready" && (
                  <button onClick={() => void run()} className="ml-1 font-medium underline">
                    Retry from this step
                  </button>
                )}
              </div>
            )}

            <BusinessCard project={project} />

            {outlines.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="inline-flex rounded-lg border border-line bg-card p-0.5 text-sm" role="tablist">
                  <TabButton active={tab === "all"} onClick={() => setTab("all")}>
                    All outlines ({outlines.length})
                  </TabButton>
                  <TabButton active={tab === "saved"} onClick={() => setTab("saved")}>
                    Saved outlines ({savedCount})
                  </TabButton>
                </div>
                {project.status === "ready" && outlines.length > savedCount && (
                  <button onClick={regenerate} className="text-sm text-muted underline-offset-2 hover:text-ink hover:underline">
                    Regenerate unapproved
                  </button>
                )}
              </div>
            )}

            {tab === "saved" && savedCount === 0 && outlines.length > 0 && (
              <p className="rounded-lg border border-dashed border-line px-4 py-8 text-center text-muted">
                No saved outlines yet. Approve an outline to save it; it&apos;ll still be here when you come back.
              </p>
            )}

            {grouped.map((g) => (
              <section key={g.name}>
                <div className="mb-3">
                  <h2 className="text-lg font-semibold text-ink">{g.name}</h2>
                  {g.why && <p className="text-sm text-muted">{g.why}</p>}
                </div>
                <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                  {g.items.map((it) =>
                    it.row ? (
                      <OutlineCard key={it.row.id} row={it.row} onChange={patchOutline} onLogChange={() => void refresh()} />
                    ) : (
                      <PlaceholderCard key={`p-${it.index}`} title={it.title} writing={running && project.status === "outlining"} />
                    ),
                  )}
                </div>
              </section>
            ))}
          </div>

          <aside className="order-1 lg:order-2">
            <div className="lg:sticky lg:top-6">
              <AgentLog state={state} running={running} />
            </div>
          </aside>
        </div>
      )}
    </main>
  );
}

function TabButton({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={`rounded-md px-3 py-1.5 font-medium transition ${active ? "bg-ink text-paper" : "text-muted hover:text-ink"}`}
    >
      {children}
    </button>
  );
}

function PlaceholderCard({ title, writing }: { title: string; writing: boolean }) {
  return (
    <div className="flex min-h-36 flex-col justify-between rounded-xl border border-dashed border-line bg-card/60 p-4">
      <h3 className="font-semibold leading-snug text-ink/70">{title}</h3>
      <p className="mt-3 flex items-center gap-2 text-sm text-muted">{writing ? <><Spinner small /> Writing outline…</> : "Not written yet"}</p>
    </div>
  );
}

type Group = { name: string; why?: string; items: { index: number; title: string; row?: OutlineRowT }[] };

function groupOutlines(state: ReturnType<typeof useProjectRun>["state"], tab: "all" | "saved"): Group[] {
  if (!state) return [];
  const { plan } = state.project;
  const byIndex = new Map(state.outlines.map((o) => [o.article_index, o]));
  const groups: Group[] = [];
  if (plan) {
    plan.categories.forEach((c, ci) => {
      const items = c.articles.map((a, ai) => {
        const index = ci * 3 + ai;
        return { index, title: a.title, row: byIndex.get(index) };
      });
      groups.push({ name: c.name, why: c.whyThisCategory, items });
    });
  } else if (state.outlines.length) {
    const cats = [...new Set(state.outlines.map((o) => o.category))];
    for (const name of cats) {
      groups.push({ name, items: state.outlines.filter((o) => o.category === name).map((o) => ({ index: o.article_index, title: o.title, row: o })) });
    }
  }
  if (tab === "saved") {
    return groups
      .map((g) => ({ ...g, items: g.items.filter((i) => i.row?.status === "approved") }))
      .filter((g) => g.items.length);
  }
  return groups;
}
