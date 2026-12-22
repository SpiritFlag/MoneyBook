"use client";

import { useCallback, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useBookAccount } from "./book-account";

const draftEvent = "moneybook:editor-draft";

export type EditorSave<T> = { nonce: string; id: string; revision?: number; payload: T };
type EditorDraft<T, P> = { version: 1; value: T; id?: string; revision?: number; pending?: EditorSave<P> };
type VolatileDraft<T, P> = { key: string | null; draft: EditorDraft<T, P> | null };

function hasObjectShape(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function readDraft<T, P>(stored: string | null): EditorDraft<T, P> | null {
  if (!stored) return null;
  try {
    const draft = JSON.parse(stored);
    if (!hasObjectShape(draft) || draft.version !== 1 || !hasObjectShape(draft.value)) return null;
    if (draft.pending !== undefined && (
      !hasObjectShape(draft.pending) || typeof draft.pending.nonce !== "string" ||
      typeof draft.pending.id !== "string" || !hasObjectShape(draft.pending.payload)
    )) return null;
    return draft as EditorDraft<T, P>;
  } catch {
    return null;
  }
}

function readStorage(key: string | null): string | null {
  try {
    return key === null ? null : window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function rejectedByServer(error: unknown) {
  if (!(error instanceof Error) || !("status" in error) || typeof error.status !== "number") return false;
  return error.status >= 400 && error.status < 500 && ![401, 408, 425, 429].includes(error.status);
}

export function useEditorDraft<T extends object, P extends object = T>(
  scope: string,
  initialValue: () => T,
  existing?: { id: string; revision: number },
  persistLocally = false,
) {
  const owner = useBookAccount();
  const key = persistLocally && owner ? "moneybook:editor:" + JSON.stringify([owner, scope]) : null;
  const [initial] = useState<EditorDraft<T, P>>(() => ({
    version: 1, value: initialValue(), id: existing?.id, revision: existing?.revision,
  }));
  const [fallback, setFallback] = useState<VolatileDraft<T, P> | null>(null);
  const volatileRef = useRef<VolatileDraft<T, P> | null>(null);
  const volatile = fallback?.key === key ? fallback : null;
  const subscribe = useCallback((listener: () => void) => {
    function onStorage(event: StorageEvent) { if (event.key === key || event.key === null) listener(); }
    function onDraft(event: Event) { if ((event as CustomEvent<string>).detail === key) listener(); }
    window.addEventListener("storage", onStorage);
    window.addEventListener(draftEvent, onDraft);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener(draftEvent, onDraft);
    };
  }, [key]);
  const snapshot = useSyncExternalStore(subscribe, useCallback(() => readStorage(key), [key]), () => null);
  const stored = useMemo(() => readDraft<T, P>(snapshot), [snapshot]);
  const active = volatile ? volatile.draft : stored;

  function readCurrent() {
    const current = volatileRef.current;
    return current?.key === key ? current.draft : readDraft<T, P>(readStorage(key));
  }

  function write(draft: EditorDraft<T, P> | null) {
    try {
      if (key === null) {
        volatileRef.current = { key, draft };
        setFallback(volatileRef.current);
        return;
      }
      if (draft) window.localStorage.setItem(key, JSON.stringify(draft));
      else window.localStorage.removeItem(key);
      if (volatileRef.current?.key === key) {
        volatileRef.current = null;
        setFallback(null);
      }
      window.dispatchEvent(new CustomEvent(draftEvent, { detail: key }));
    } catch {
      // A private browser or a full disk should not make an open editor unusable.
      volatileRef.current = { key, draft };
      setFallback(volatileRef.current);
    }
  }

  function update(change: T | ((value: T) => T)) {
    const current = readCurrent() ?? initial;
    if (current.pending) return;
    const value = typeof change === "function" ? (change as (value: T) => T)(current.value) : change;
    write({ ...current, value });
  }

  function begin(payload: P): EditorSave<P> {
    const current = readCurrent() ?? initial;
    if (current.pending) return current.pending;
    const id = current.id ?? crypto.randomUUID();
    const pending = { id, nonce: crypto.randomUUID(), revision: current.revision, payload };
    // Record the exact request before issuing it so a reload cannot generate a second transaction.
    write({ ...current, id, pending });
    return pending;
  }

  function complete(attempt: EditorSave<P>) {
    if (readCurrent()?.pending?.nonce === attempt.nonce) write(null);
  }

  function reject(attempt: EditorSave<P>, error: unknown) {
    const current = readCurrent();
    if (current?.pending?.nonce === attempt.nonce && rejectedByServer(error)) {
      write({ ...current, pending: undefined });
    }
  }

  function discard() {
    if (!readCurrent()?.pending) write(null);
  }

  return {
    value: (active ?? initial).value,
    revision: (active ?? initial).revision,
    dirty: active !== null,
    storageFailed: persistLocally && volatile !== null,
    pending: active?.pending,
    update, begin, complete, reject, discard,
  };
}
