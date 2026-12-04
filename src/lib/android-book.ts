"use client";

import { createContext, useContext, useSyncExternalStore } from "react";

interface AndroidBookBridge {
  postMessage(message: string): void;
  addEventListener(type: "message", receive: (event: MessageEvent<string>) => void): void;
  removeEventListener(type: "message", receive: (event: MessageEvent<string>) => void): void;
}

declare global {
  interface Window {
    MoneyBookAndroid?: AndroidBookBridge;
  }
}

type AndroidRequest =
  | { type: "identity" }
  | { type: "request"; path: string; method: string; body?: string };

type AndroidResponse = { id: string; status: number; body: string };
const methods = new Set(["GET", "POST", "PUT", "PATCH", "DELETE"]);

export const BookAccountContext = createContext<string | null>(null);

export function useBookAccount() {
  return useContext(BookAccountContext);
}

function bookBridge() {
  if (typeof window === "undefined") return undefined;
  const bridge = window.MoneyBookAndroid;
  return typeof bridge?.postMessage === "function" ? bridge : undefined;
}

const subscribeToBridge = () => () => undefined;

export function useAndroidBook() {
  // AndroidX injects the object before page scripts. Its presence is stable within this document.
  return useSyncExternalStore(subscribeToBridge, () => Boolean(bookBridge()), () => false);
}

function androidRequest(bridge: AndroidBookBridge, message: AndroidRequest, signal?: AbortSignal) {
  return new Promise<AndroidResponse>((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason);
      return;
    }
    const id = crypto.randomUUID();
    const timeout = window.setTimeout(() => {
      cleanUp();
      reject(new Error("앱에서 장부에 연결하는 데 시간이 걸리고 있어요. 다시 시도해 주세요."));
    }, 45_000);

    function cleanUp() {
      window.clearTimeout(timeout);
      bridge.removeEventListener("message", receive);
      signal?.removeEventListener("abort", abort);
    }

    function abort() {
      cleanUp();
      reject(signal?.reason);
    }

    function receive(event: MessageEvent<string>) {
      let reply: Partial<AndroidResponse>;
      try {
        reply = JSON.parse(event.data);
      } catch {
        return;
      }
      if (reply?.id !== id) return;
      cleanUp();
      if (typeof reply.body !== "string" || typeof reply.status !== "number" ||
        !Number.isInteger(reply.status) || reply.status < 200 || reply.status > 599) {
        reject(new Error("앱에서 받은 장부 응답을 읽을 수 없어요."));
        return;
      }
      resolve({ id, status: reply.status, body: reply.body });
    }

    bridge.addEventListener("message", receive);
    signal?.addEventListener("abort", abort, { once: true });
    try {
      bridge.postMessage(JSON.stringify({ id, ...message }));
    } catch (error) {
      cleanUp();
      reject(error);
    }
  });
}

export async function getAndroidBookAccount(signal?: AbortSignal) {
  const bridge = bookBridge();
  if (!bridge) throw new Error("머니북 앱에서 장부를 다시 열어 주세요.");
  const reply = await androidRequest(bridge, { type: "identity" }, signal);
  if (reply.status !== 200) throw new Error("머니북 앱에서 로그인한 뒤 장부를 다시 열어 주세요.");
  const body: { userId?: unknown } | null = JSON.parse(reply.body);
  if (typeof body?.userId !== "string" || !body.userId) throw new Error("머니북 앱 계정을 확인하지 못했어요.");
  return body.userId;
}

export async function bookFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const bridge = bookBridge();
  if (!bridge) return fetch(input, init);

  const request = new Request(input instanceof Request ? input : new URL(input, window.location.href), init);
  const url = new URL(request.url);
  if (url.origin !== window.location.origin || !url.pathname.startsWith("/api/") || !methods.has(request.method)) {
    throw new Error("이 요청은 머니북 앱에서 열 수 없어요.");
  }
  const body = request.body ? await request.text() : undefined;
  const reply = await androidRequest(bridge, {
    type: "request", path: url.pathname + url.search, method: request.method, body,
  }, request.signal);
  const responseBody = [204, 205, 304].includes(reply.status) ? null : reply.body;
  return new Response(responseBody, {
    status: reply.status,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
}
