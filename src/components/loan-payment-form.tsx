"use client";
import Link from "next/link";
import { useRef, useState, type FormEvent } from "react";
import { useSWRConfig } from "swr";
import { loanDate, loanWon, type LoanSample, type LoanScheduleRow } from "@/lib/loan";
import { loanPaymentInputSchema, loanScheduleKey, loanScheduleBasis, type LoanPaymentInput } from "@/lib/loan-payment";
import { todayInSeoul } from "@/lib/date";
import { availableForEntry } from "@/lib/entry-assets";
import { useAssets } from "@/lib/use-assets";
import { useUnsavedChanges } from "@/lib/use-unsaved-changes";
import { useEditorDraft } from "@/lib/use-editor-draft";
import { bookFetch } from "@/lib/android-book";
import type { Expense } from "@/lib/expense";
import { EditorDraftNotice, Field } from "./form-fields";
import { TimeInput } from "./time-input";
import { Button } from "./ui/button";
import { LedgerState } from "./ledger-state";

type PaymentEditorDraft = { date: string; time: string | null; assetId: string; principal: string; interest: string; fee: string; memo: string; scheduleBasis: string };

export function LoanPaymentForm({ loan, row, existing, onClose, onSaved }: { loan: Pick<LoanSample, "id" | "name" | "informationDate">; row: LoanScheduleRow; existing?: Expense; onClose: () => void; onSaved: () => void }) {
  const assets = useAssets();
  const { mutate } = useSWRConfig();
  const scheduleKey = loanScheduleKey(row);
  const editorDraft = useEditorDraft<PaymentEditorDraft, LoanPaymentInput>(
    JSON.stringify(["loan-payment", loan.id, scheduleKey, existing?.id ?? null]),
    () => ({
      date: existing?.paymentDate ?? row.dueDate ?? todayInSeoul(),
      time: existing?.time ?? null,
      assetId: existing?.assetId ?? "",
      principal: String(existing?.loanPayment?.principal ?? row.principal),
      interest: String(existing?.loanPayment?.interest ?? row.interest),
      fee: String(existing?.loanPayment?.fee ?? row.fee),
      memo: existing?.memo ?? "",
      scheduleBasis: loanScheduleBasis(row),
    }),
    existing,
  );
  const { date, time, assetId: selectedAccount, principal, interest, fee, memo, scheduleBasis } = editorDraft.value;
  const retainedAccount = selectedAccount === existing?.assetId ? selectedAccount : undefined;
  const accounts = (assets.data ?? []).filter(asset => availableForEntry(asset, retainedAccount) && asset.kind === "account" && asset.currency === "KRW");
  const account = accounts.some(asset => asset.id === selectedAccount) ? selectedAccount : "";
  const submitting = useRef(false);
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  useUnsavedChanges(editorDraft.dirty && editorDraft.storageFailed && !busy);
  function change<K extends keyof PaymentEditorDraft>(field: K, value: PaymentEditorDraft[K]) {
    editorDraft.update(previous => ({ ...previous, [field]: value }));
    setError("");
  }
  function close() {
    if (busy) return;
    if (!editorDraft.pending) {
      if (editorDraft.dirty && !window.confirm("작성 중인 초안을 버리고 돌아갈까요?")) return;
      editorDraft.discard();
    }
    onClose();
  }
  const total = Number(principal) + Number(interest) + Number(fee);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (submitting.current) return;
    let attempt = editorDraft.pending;
    if (!attempt) {
      const parsed = loanPaymentInputSchema.safeParse({ loanId: loan.id, scheduleKey, scheduleBasis, date, time, assetId: account, principal: principal === "" ? NaN : Number(principal), interest: interest === "" ? NaN : Number(interest), fee: fee === "" ? NaN : Number(fee), memo });
      if (!parsed.success) { setError(parsed.error.issues[0].message); return; }
      attempt = editorDraft.begin(parsed.data);
    }
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      const response = await bookFetch("/api/loans/repayments", {
        method: attempt.revision === undefined ? "POST" : "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: attempt.id, revision: attempt.revision, payment: attempt.payload }),
      });
      if (!response.ok) {
        const body = await response.json();
        throw Object.assign(new Error(body.message ?? "납입을 저장하지 못했어요."), { status: response.status });
      }
      editorDraft.complete(attempt);
      await mutate(key => typeof key === "string" && (key.startsWith("/api/loans") || ["/api/expenses", "/api/operations", "/api/trash"].includes(key))).catch(() => {});
      onSaved();
    } catch (cause) {
      editorDraft.reject(attempt, cause);
      setError(cause instanceof Error ? cause.message : "납입을 저장하지 못했어요.");
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }
  if (!assets.data && !editorDraft.pending) return <LedgerState error={assets.error} retry={() => { void assets.mutate(); }} />;
  return <form onSubmit={submit} className="book-sheet rounded-3xl bg-card p-6 sm:p-8">
    <p className="text-sm text-primary">{loan.name}</p><h1 className="mt-2 text-2xl font-semibold">원리금 납입 {existing ? "수정" : "기록"}</h1>
    <div className="my-6 rounded-2xl bg-secondary/50 p-4 text-sm leading-7"><p className="font-medium">{row.displayLabel ?? (row.installment === null ? "상환 일정" : `${row.installment}회차`)} · 예정일 {row.dueDate ? loanDate(row.dueDate) : "미확인"}</p><p>예정 원금 {loanWon(row.principal)} · 이자 {loanWon(row.interest)}{row.fee ? ` · 수수료 ${loanWon(row.fee)}` : ""}</p><p className="mt-1 text-xs text-muted-foreground">예정일과 예정액은 보존해요. 아래에는 실제 출금 내역을 입력해 주세요.</p></div>
    <fieldset disabled={busy || Boolean(editorDraft.pending)} className="grid gap-5 sm:grid-cols-2">
      <Field label="실제 출금일"><input required type="date" className="form-control" value={date} onChange={event => change("date", event.target.value)} /></Field>
      <Field label="출금 시각" hint="모르면 비워 두세요."><TimeInput value={time} onChange={value => change("time", value)} /></Field>
      <Field label="출금 계좌" className="sm:col-span-2"><select required className="form-control" value={account} onChange={event => change("assetId", event.target.value)}><option value="">원화 계좌 선택</option>{accounts.map(asset => <option key={asset.id} value={asset.id}>{asset.name}</option>)}</select></Field>
      {!accounts.length ? <p className="text-sm sm:col-span-2">먼저 <Link href="/assets/new" className="text-primary underline">원화 계좌를 등록</Link>해 주세요.</p> : null}
      <Field label="상환 원금"><input required type="number" min="0" max="999999999999" step="1" className="form-control" value={principal} onChange={event => change("principal", event.target.value)} /></Field>
      <Field label="이자"><input required type="number" min="0" max="999999999999" step="1" className="form-control" value={interest} onChange={event => change("interest", event.target.value)} /></Field>
      <Field label="수수료"><input required type="number" min="0" max="999999999999" step="1" className="form-control" value={fee} onChange={event => change("fee", event.target.value)} /></Field>
      <Field label="메모" className="sm:col-span-2"><textarea maxLength={2000} className="form-control" value={memo} onChange={event => change("memo", event.target.value)} /></Field>
    </fieldset>
    <div aria-live="polite" className="my-6 rounded-2xl bg-background p-5 text-sm leading-7"><p className="font-semibold">실제 출금 {Number.isFinite(total) ? loanWon(total) : "금액 확인 필요"}</p><p>소비 반영 · 이자와 수수료 {Number.isFinite(Number(interest) + Number(fee)) ? loanWon(Number(interest) + Number(fee)) : "금액 확인 필요"}</p><p className="mt-2 text-xs text-muted-foreground">원금은 소비에서 제외해요. 확인 기준일({loanDate(loan.informationDate)}) 이전·당일 납입은 확인 잔액에서 다시 빼지 않아요. 같은 출금을 일반 지출에 따로 입력하지 마세요.</p></div>
    {error ? <p role="alert" className="mb-4 text-sm text-red-700">{error}</p> : null}
    <EditorDraftNotice pending={Boolean(editorDraft.pending) && !busy} storageFailed={editorDraft.storageFailed} />
    <div className="mt-4 flex flex-wrap gap-3"><Button disabled={busy || (!editorDraft.pending && !accounts.length)} type="submit">{busy ? "저장 중…" : editorDraft.pending ? "저장 결과 다시 확인" : "납입 저장"}</Button><Button disabled={busy} variant="secondary" type="button" onClick={close}>돌아가기</Button></div>
  </form>;
}
