"use client";

/**
 * The browser orchestrates a run as a series of short API calls (one bounded step each),
 * so no request hits a function time limit and a reload resumes from the last finished step.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError } from "./api";
import type { OutlineRowT, State } from "./types";

const OUTLINE_CONCURRENCY = 3;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function useProjectRun(projectId: string | null) {
  // Everything is keyed by project id, so switching projects never shows stale data.
  const [stateRaw, setState] = useState<State | null>(null);
  const [runningFor, setRunningFor] = useState<string | null>(null);
  const [runErrorRaw, setRunErrorRaw] = useState<{ id: string; message: string } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const runToken = useRef(0);
  const idRef = useRef<string | null>(null);

  const state = stateRaw && stateRaw.project.id === projectId ? stateRaw : null;
  const running = !!projectId && runningFor === projectId;
  const runError = runErrorRaw && runErrorRaw.id === projectId ? runErrorRaw.message : null;
  const setRunError = useCallback((message: string | null) => {
    setRunErrorRaw(message && idRef.current ? { id: idRef.current, message } : null);
  }, []);

  const refresh = useCallback(async (): Promise<State | null> => {
    const id = idRef.current;
    if (!id) return null;
    try {
      const s = await api<State>(`/api/projects/${id}`);
      if (idRef.current === id) {
        setState(s);
        setLoadError(null);
      }
      return s;
    } catch (e) {
      setLoadError((e as Error).message);
      return null;
    }
  }, []);

  /** Replace one outline in local state (approve / rewrite) without touching the others. */
  const patchOutline = useCallback((row: OutlineRowT) => {
    setState((s) => (s ? { ...s, outlines: s.outlines.map((o) => (o.id === row.id ? row : o)) } : s));
  }, []);

  const run = useCallback(async () => {
    const id = idRef.current;
    if (!id) return;
    const token = ++runToken.current;
    const alive = () => runToken.current === token && idRef.current === id;
    setRunningFor(id);
    setRunErrorRaw(null);

    try {
      let busyWaits = 0;
      for (let guard = 0; guard < 80 && alive(); guard++) {
        const s = await refresh();
        if (!s || !alive()) break;
        const status = s.project.status;
        if (status === "ready") break;

        try {
          if (status === "new" || status === "exploring") await api(`/api/projects/${id}/explore`, {});
          else if (status === "researching") await api(`/api/projects/${id}/research`, {});
          else if (status === "planning") await api(`/api/projects/${id}/plan`, {});
          else if (status === "outlining") await writeOutlines(id, s, alive, refresh);
          else if (status === "reviewing") await api(`/api/projects/${id}/review`, {});
          else break;
          busyWaits = 0;
        } catch (e) {
          if (e instanceof ApiError && e.busy && busyWaits < 100) {
            // Another tab is running this step: wait and watch instead.
            busyWaits++;
            await sleep(4000);
            continue;
          }
          throw e;
        }
      }
    } catch (e) {
      if (alive()) setRunErrorRaw({ id, message: (e as Error).message });
    } finally {
      setRunningFor((cur) => (cur === id ? null : cur));
      if (alive()) await refresh();
    }
  }, [refresh]);

  const stop = useCallback(() => {
    runToken.current++;
    setRunningFor(null);
  }, []);

  // Load when the project changes (cancels any run for the previous project).
  useEffect(() => {
    idRef.current = projectId;
    runToken.current++;
    if (projectId) void refresh();
  }, [projectId, refresh]);

  // Poll while running so log lines from parallel calls appear live.
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => void refresh(), 3500);
    return () => clearInterval(t);
  }, [running, refresh]);

  return { state, running, runError, loadError, run, stop, refresh, patchOutline, setRunError };
}

/** Write all missing outlines, OUTLINE_CONCURRENCY at a time. */
async function writeOutlines(id: string, s: State, alive: () => boolean, refresh: () => Promise<State | null>) {
  const have = new Set(s.outlines.map((o) => o.article_index));
  const queue = Array.from({ length: 9 }, (_, i) => i).filter((i) => !have.has(i));
  if (!queue.length) {
    // All written: nudge the server to advance (idempotent).
    await api(`/api/projects/${id}/outline`, { articleIndex: 0 });
    return;
  }
  let firstError: Error | null = null;
  const worker = async () => {
    while (queue.length && alive() && !firstError) {
      const idx = queue.shift()!;
      try {
        await api(`/api/projects/${id}/outline`, { articleIndex: idx });
        void refresh();
      } catch (e) {
        firstError ??= e as Error;
      }
    }
  };
  await Promise.all(Array.from({ length: OUTLINE_CONCURRENCY }, worker));
  if (firstError) throw firstError;
}
