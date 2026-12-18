"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "@/components/api";
import { BusinessCard } from "@/components/BusinessCard";
import { OutlineCard, type Mark } from "@/components/OutlineCard";
import { RecentList, UrlForm } from "@/components/UrlForm";
import { useProjectRun } from "@/components/useProjectRun";
import type { OutlineRowT, Recent } from "@/components/types";
import { AgentLogInline, AgentLogSidebar, LOG_PANEL_CLOSED, LOG_PANEL_OPEN, PhaseProgress, Spinner, type SectionKey } from "@/components/AgentLog";

const LS_KEY = "boa:lastProject";
const LOG_OPEN_KEY = "boa:logOpen";
const selKey = (projectId: string) => `boa:selection:${projectId}`;

type Marks = Record<string, Mark>;

function loadMarks(projectId: string): Marks {
  try {
    return JSON.parse(localStorage.getItem(selKey(projectId)) || "{}") as Marks;
  } catch {
    return {};
  }
}

function storeMarks(projectId: string, marks: Marks) {
  try {
    if (Object.keys(marks).length) localStorage.setItem(selKey(projectId), JSON.stringify(marks));
    else localStorage.removeItem(selKey(projectId));
  } catch {
    /* unsaved marks are a convenience; ignore storage errors */
  }
}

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
  const [sections, setSections] = useState<Record<SectionKey, boolean>>({ log: true, history: true });

  function toggleSection(key: SectionKey, forceOpen?: boolean) {
    setSections((s) => ({ ...s, [key]: forceOpen ?? !s[key] }));
  }
  const [logOpen, setLogOpen] = useState(false);

  useEffect(() => {
    try {
      // Restore the viewer's last choice for the log panel (browser-only, so after mount).
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (localStorage.getItem(LOG_OPEN_KEY) === "0") setLogOpen(false);
    } catch {
      /* storage unavailable: keep the default */
    }
  }, []);

  function toggleLog() {
    setLogOpen((open) => {
      try {
        localStorage.setItem(LOG_OPEN_KEY, open ? "0" : "1");
      } catch {
        /* ignore */
      }
      return !open;
    });
  }
  const [autoRunFor, setAutoRunFor] = useState<string | null>(null);
  const { state, running, runError, loadError, run, stop, refresh, patchOutline } = useProjectRun(projectId);
  const [deleting, setDeleting] = useState(false);
  // ✓/✗ marks are a local draft until "Save selection"; kept per project so a reload doesn't lose them.
  const [marksState, setMarksState] = useState<{ projectId: string | null; marks: Marks }>({ projectId: null, marks: {} });
  const [savingSelection, setSavingSelection] = useState(false);
  const [selectionError, setSelectionError] = useState<string | null>(null);
  if (projectId && marksState.projectId !== projectId && typeof window !== "undefined") {
    setMarksState({ projectId, marks: loadMarks(projectId) });
  }
  const outlineIds = new Set((state?.outlines ?? []).filter((o) => o.status !== "approved").map((o) => o.id));
  const marks: Marks = Object.fromEntries(Object.entries(marksState.projectId === projectId ? marksState.marks : {}).filter(([id]) => outlineIds.has(id)));

  function setMark(outlineId: string, mark: Mark | null) {
    if (!projectId) return;
    const next = { ...marks };
    if (mark) next[outlineId] = mark;
    else delete next[outlineId];
    setMarksState({ projectId, marks: next });
    storeMarks(projectId, next);
  }

  async function saveSelection() {
    if (!projectId) return;
    const approve = Object.keys(marks).filter((id) => marks[id] === "approve");
    const reject = Object.keys(marks).filter((id) => marks[id] === "reject");
    if (reject.length && !window.confirm(`Save ${approve.length} and permanently delete ${reject.length} rejected outline${reject.length === 1 ? "" : "s"}?`)) return;
    setSavingSelection(true);
    setSelectionError(null);
    try {
      await api(`/api/projects/${projectId}/selection`, { approve, reject });
      setMarksState({ projectId, marks: {} });
      storeMarks(projectId, {});
      await refresh();
    } catch (e) {
      setSelectionError((e as Error).message);
    } finally {
      setSavingSelection(false);
    }
  }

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

  async function deleteWebsite() {
    if (!projectId || !state) return;
    const { domain } = state.project;
    const saved = state.outlines.filter((o) => o.status === "approved").length;
    const ok = window.confirm(
      `Delete ${domain} and all ${state.outlines.length} of its outlines${saved ? ` (including ${saved} saved)` : ""}?\n\n` +
        "This also removes the agent log. It can't be undone, and the outlines disappear for everyone using this link.",
    );
    if (!ok) return;
    setDeleting(true);
    stop(); // don't keep calling steps for a project that's about to disappear
    try {
      await api(`/api/projects/${projectId}`, undefined, "DELETE");
      storeMarks(projectId, {});
      setProjectId(null);
      rememberProject(null);
      setFormError(null);
      void loadRecent();
    } catch (e) {
      setFormError((e as Error).message);
    } finally {
      setDeleting(false);
    }
  }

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
    <div
      className="lg:pr-[var(--log-w)] lg:transition-[padding] lg:duration-200"
      style={{ "--log-w": logOpen ? LOG_PANEL_OPEN : LOG_PANEL_CLOSED } as React.CSSProperties}
    >
      <main className="mx-auto w-full max-w-4xl px-4 pb-28 pt-8 sm:px-6 sm:pt-12">
        <header className="mb-6">
          <h1 className="text-2xl font-semibold tracking-tight text-ink sm:text-3xl">Blog Outline Agent</h1>
          <p className="mt-1 max-w-2xl text-muted">
            Paste a business website. An AI agent reads the site, researches competitors, plans 3 blog categories with 3 articles each, writes and
            self-reviews an outline for every article. Keep (✓) or discard (✕) each one, or tell it what to change.
          </p>
        </header>

        <div className="max-w-3xl">
          <UrlForm onSubmit={submitUrl} busy={creating} error={formError} />
        </div>
        {formError && (
          <p role="alert" className="mt-2 hidden text-sm text-danger sm:block">
            {formError}
          </p>
        )}
        <div className="lg:hidden">
          <RecentList items={recent} onOpen={(id) => openProject(id)} activeId={projectId} />
        </div>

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
          <div className="mt-8">
            <div className="min-w-0 space-y-6">
              <AgentLogInline state={state} running={running} />
              <div className="flex flex-wrap items-center justify-between gap-3">
                <PhaseProgress status={project.status} running={running} />
                <div className="flex items-center gap-2">
                  {!running && project.status !== "ready" && project.status !== "error" && (
                    <button onClick={() => void run()} className="rounded-lg bg-accent px-3.5 py-2 text-sm font-medium text-paper hover:opacity-90">
                      {project.status === "new" ? "Start" : "Resume"}
                    </button>
                  )}
                  <button
                    onClick={deleteWebsite}
                    disabled={deleting}
                    title="Delete this website and all its outlines"
                    className="rounded-lg border border-danger/40 px-3 py-2 text-sm font-medium text-danger hover:bg-danger/10 disabled:opacity-50"
                  >
                    {deleting ? "Deleting…" : "Delete Article"}
                  </button>
                </div>
              </div>

              {error && !running && (
                <div role="alert" className="rounded-lg border border-danger/30 bg-danger/10 px-4 py-3 text-sm text-danger">
                  <strong className="font-semibold">Stopped:</strong> {error}{" "}
                  {project.status === "error" ? (
                    <span className="ml-1">Enter a different website above.</span>
                  ) : (
                    project.status !== "ready" && (
                      <button onClick={() => void run()} className="ml-1 font-medium underline">
                        Retry from this step
                      </button>
                    )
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
                  {project.status === "ready" && (outlines.length > savedCount || outlines.length < 9) && (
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
                  <div className="grid gap-4 md:grid-cols-2">
                    {g.items.map((it) =>
                      it.row ? (
                        <OutlineCard
                          key={it.row.id}
                          row={it.row}
                          onChange={patchOutline}
                          onLogChange={() => void refresh()}
                          mark={marks[it.row.id] ?? null}
                          onMark={(m) => setMark(it.row!.id, m)}
                          canMark={project.status === "ready" && !savingSelection}
                        />
                      ) : (
                        <PlaceholderCard
                          key={`p-${it.index}`}
                          title={it.title}
                          writing={running && project.status === "outlining"}
                          discarded={project.status === "ready"}
                        />
                      ),
                    )}
                  </div>
                </section>
              ))}
            </div>

            {project.status === "ready" && outlines.some((o) => o.status !== "approved") && (
              <SelectionBar
                marks={marks}
                saving={savingSelection}
                error={selectionError}
                onSave={saveSelection}
                onClear={() => {
                  setMarksState({ projectId, marks: {} });
                  if (projectId) storeMarks(projectId, {});
                }}
              />
            )}
          </div>
        )}
      </main>

      {/* Desktop side panel: always present, so History is available before a website is opened. */}
      <AgentLogSidebar
        state={state}
        running={running}
        open={logOpen}
        onToggle={toggleLog}
        recent={recent}
        activeId={projectId}
        onOpen={(id) => openProject(id)}
        sections={sections}
        onToggleSection={toggleSection}
      />
    </div>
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

function PlaceholderCard({ title, writing, discarded }: { title: string; writing: boolean; discarded: boolean }) {
  return (
    <div className="flex min-h-36 flex-col justify-between rounded-xl border border-dashed border-line bg-card/60 p-4">
      <h3 className={`font-semibold leading-snug ${discarded ? "text-muted line-through" : "text-ink/70"}`}>{title}</h3>
      <p className="mt-3 flex items-center gap-2 text-sm text-muted">
        {writing ? (
          <>
            <Spinner small /> Writing outline…
          </>
        ) : discarded ? (
          "Discarded. Use “Regenerate unapproved” to write a new one."
        ) : (
          "Not written yet"
        )}
      </p>
    </div>
  );
}

function SelectionBar({
  marks,
  saving,
  error,
  onSave,
  onClear,
}: {
  marks: Marks;
  saving: boolean;
  error: string | null;
  onSave: () => void;
  onClear: () => void;
}) {
  const approve = Object.values(marks).filter((m) => m === "approve").length;
  const reject = Object.values(marks).filter((m) => m === "reject").length;
  const any = approve + reject > 0;
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-0 z-20 flex justify-center px-4 pb-4 lg:right-[var(--log-w)]">
      <div className="pointer-events-auto flex w-full max-w-2xl flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-line bg-card px-4 py-3 shadow-lg">
        <p className="min-w-0 flex-1 text-sm text-ink">
          {any ? (
            <>
              <span className="font-semibold text-ok">{approve} selected</span>
              <span className="text-muted"> · </span>
              <span className="font-semibold text-danger">{reject} rejected</span>
              <span className="block text-xs text-muted">Selected outlines are saved; rejected ones are deleted. Unmarked stay pending.</span>
            </>
          ) : (
            <span className="text-muted">Use ✓ or ✕ on each card to keep or discard it, then save your selection.</span>
          )}
          {error && <span className="block text-xs text-danger">{error}</span>}
        </p>
        {any && (
          <button onClick={onClear} disabled={saving} className="text-sm text-muted hover:text-ink">
            Clear
          </button>
        )}
        <button
          onClick={onSave}
          disabled={!any || saving}
          className="rounded-lg bg-ink px-4 py-2 text-sm font-medium text-paper hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {saving ? "Saving…" : "Save selection"}
        </button>
      </div>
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
