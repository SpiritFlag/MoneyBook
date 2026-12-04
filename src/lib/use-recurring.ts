"use client";
import { bookFetch } from "./android-book";

import useSWR from "swr";
import type { Expense } from "./expense";
import type { RecurringEnd } from "./recurring";

type RecurringSnapshot = { expenses: Expense[]; ends: RecurringEnd[] };
async function fetchRecurring(url: string): Promise<RecurringSnapshot> {
  const response = await bookFetch(url, { cache: "no-store" });
  const body = await response.json();
  if (!response.ok) throw new Error(body.message ?? "반복 거래를 불러오지 못했어요.");
  return body;
}
export function useRecurring(enabled = true) {
  return useSWR(enabled ? "/api/recurring" : null, fetchRecurring, { dedupingInterval: 0, errorRetryCount: 2 });
}
