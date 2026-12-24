"use client";

import { useEffect, useState } from "react";
import { DEFAULT_CALLING, type CallingSettings } from "@/lib/calling/calling";

/** Workspace calling settings + my extension, fetched once per page
 *  load and shared by every Call button. */
export interface CallingState {
  calling: CallingSettings;
  extension: string | null;
}

let cache: Promise<CallingState> | null = null;
const listeners = new Set<(s: CallingState) => void>();

function load(): Promise<CallingState> {
  cache ??= fetch("/api/calling")
    .then((r) => (r.ok ? r.json() : null))
    .then((j) => ({
      calling: { ...DEFAULT_CALLING, ...(j?.calling ?? {}) },
      extension: j?.extension ?? null,
    }))
    .catch(() => ({ calling: DEFAULT_CALLING, extension: null }));
  return cache;
}

/** Call after saving Settings → Calling so buttons pick it up. */
export function refreshCalling(): void {
  cache = null;
  void load().then((s) => listeners.forEach((l) => l(s)));
}

export function useCalling(): CallingState | null {
  const [state, setState] = useState<CallingState | null>(null);
  useEffect(() => {
    let alive = true;
    void load().then((s) => alive && setState(s));
    const l = (s: CallingState) => setState(s);
    listeners.add(l);
    return () => {
      alive = false;
      listeners.delete(l);
    };
  }, []);
  return state;
}
