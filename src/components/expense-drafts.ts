"use client";

import useSWR from "swr";
import type { Expense, ExpenseInput } from "@/lib/expense";
import type { ExpenseTimeDraft } from "@/lib/expense-time";
import type { SharedDraft } from "@/lib/shared-draft";

export const expenseDraftsKey = "/api/expense-drafts";
export type ExpenseDraft = SharedDraft;

export async function fetchExpenseDrafts(): Promise<ExpenseDraft[]> {
  const response = await fetch(expenseDraftsKey, { cache: "no-store" });
  const body = await response.json();
  if (!response.ok) throw new Error(body.message ?? "초안을 불러오지 못했어요.");
  return body;
}

export function useExpenseDrafts(editing = false) {
  // The revision check at save time protects the editor from concurrent changes.
  // A background refresh must not replace a half-written form.
  return useSWR(expenseDraftsKey, fetchExpenseDrafts, {
    errorRetryCount: 2, revalidateOnFocus: !editing, revalidateOnReconnect: !editing,
  });
}

type DraftChange = { id: string; revision: number };

export async function updateDraft(input: DraftChange & { expense: ExpenseTimeDraft }): Promise<ExpenseDraft> {
  return sendDraft("PUT", input);
}

export async function finalizeDraft(input: DraftChange & { expense: ExpenseInput }): Promise<Expense[]> {
  try {
    return await sendDraft("POST", input);
  } catch (error) {
    if (!isDuplicate(error)) throw error;
    if (!window.confirm(`${error.message}\n별개의 지출이 맞나요? 확인하면 새 지출로 기록해요.`)) {
      throw Object.assign(new Error("확정을 취소했어요. 기존 거래를 확인해 주세요."), { status: 409, code: error.code });
    }
    return sendDraft("POST", { ...input, allowDuplicate: true });
  }
}

function isDuplicate(error: unknown): error is Error & { code: "possible_duplicate" } {
  return error instanceof Error && "code" in error && error.code === "possible_duplicate";
}

export function isDraftConflict(error: unknown) {
  return error instanceof Error && "status" in error && (error.status === 404 || error.status === 409) && !isDuplicate(error);
}

async function sendDraft(method: "PUT" | "POST", input: DraftChange & { expense: ExpenseInput; allowDuplicate?: boolean }) {
  const response = await fetch(expenseDraftsKey, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  const body = await response.json();
  if (response.ok) return body;
  throw Object.assign(new Error(body.message ?? "초안을 저장하지 못했어요."), { status: response.status, code: body.code });
}
