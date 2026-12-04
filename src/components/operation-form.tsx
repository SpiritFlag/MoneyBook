"use client";
import { operationWithAvailableAssets } from "@/lib/entry-assets";
import { useCurrencies } from "@/lib/use-currencies";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { useSWRConfig } from "swr";
import { Button } from "./ui/button";
import { EditorDraftNotice, Field } from "./form-fields";
import {
  TransferEditor,
  JourneyEditor,
  AllocationEditor,
  StatementEditor,
  PaymentEditor,
  AssetSelect,
  MoneyField,
  DateTimeFields,
} from "./operation-editors";
import {
  newOperation,
  incomeCategories,
  changeOperationDate,
  newRow,
  operationLabels,
  operationInputSchema,
  remainingCardAmount,
  installmentRefundableAmount,
  statementRowMatchesExpense,
  cancelled,
  type OperationKind,
  type OperationInput,
  type Operation,
  type BookData,
} from "@/lib/operations";
import { expenseInputSchema, type Currency, type Expense } from "@/lib/expense";
import { saveOperation, operationsKey } from "@/lib/use-operations";
import { ledgerKey } from "@/lib/use-expenses";
import { useUnsavedChanges } from "@/lib/use-unsaved-changes";
import { useEditorDraft } from "@/lib/use-editor-draft";
import { useAndroidBook } from "@/lib/android-book";
import { newTransitLeg } from "@/lib/transit";
import { defaultTransitAsset } from "@/lib/transit-assets";
import { normalizeTransitOperation } from "@/lib/operations";
import { TransitEditor } from "./transit-editor";
import { formatMoney } from "@/lib/expense";

function cancellationDefaults(expense: Expense | undefined, operations: Operation[], date: string) {
  const billed = expense && operations.filter(op => op.kind === "statement" && op.verified && op.payment &&
    op.selected.some(rowId => statementRowMatchesExpense(rowId, expense.id))).sort((a, b) => b.month.localeCompare(a.month))[0];
  const currentMonth = date.slice(0, 7);
  const [year, month] = (billed && billed.month > currentMonth ? billed.month : currentMonth).split("-").map(Number);
  const amount = !expense ? 0 : expense.installmentMonths && billed
    ? installmentRefundableAmount(expense, operations, "", date)
    : remainingCardAmount(expense, operations);
  return {
    sourceId: expense?.id ?? "", sourceRevision: expense?.revision, amount: String(amount ?? 0),
    cancelScope: "full" as const, cancelRoute: billed ? "credit" as const : "exclude" as const,
    month: new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 7), payment: null,
  };
}

export function OperationForm({
  kind,
  date,
  book,
  existing,
  source = "",
  initialStatement,
  draftScope,
}: {
  kind: OperationKind;
  date: string;
  book: BookData;
  existing?: Operation;
  source?: string;
  initialStatement?: { card: string; start: string | null; end: string | null };
  draftScope?: string;
}) {
  const { mutate } = useSWRConfig();
  const currencyDefinitions = useCurrencies();
  const currencies = currencyDefinitions.options;
  const router = useRouter();
  const android = useAndroidBook();
  const editorDraft = useEditorDraft<OperationInput>(
    JSON.stringify(["operation", existing?.id ?? null, existing ? null : draftScope ?? [kind, source, initialStatement ?? null]]),
    () => {
      if (existing) return { ...structuredClone(existing), ...(kind === "cancel" ? { sourceRevision: book.expenses.find(e => e.id === existing.sourceId)?.revision } : {}) };
      const next = newOperation(kind, date);
      if (kind === "statement" && initialStatement) {
        next.card = initialStatement.card;
        if (initialStatement.start) next.start = initialStatement.start;
        if (initialStatement.end) next.end = initialStatement.end;
      }
      if (kind === "transit") { next.journey = [newTransitLeg("first")]; next.assetId = defaultTransitAsset(book.assets.filter(asset => !asset.hidden), book.operations); }
      if (["transfer", "transit", "toll"].includes(kind))
        next.rows = [newRow(date, "first")];
      if (["recovery", "insurance"].includes(kind))
        next.allocations = [
          { targetId: source, itemId: "", amount: "0", deductible: "0" },
        ];
      next.sourceId = source;
      const expense = book.expenses.find((e) => e.id === source);
      if (expense && kind === "template") {
        next.template = expenseInputSchema.parse(expense);
        next.title = expense.title;
      }
      if (expense && kind === "cancel") {
        Object.assign(next, cancellationDefaults(expense, book.operations, date), { title: `${expense.title} 취소` });
      }
      return next;
    },
    existing,
  );
  const value = operationWithAvailableAssets(editorDraft.value, book.assets, existing);
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const submitting = useRef(false);
  useUnsavedChanges(editorDraft.dirty && editorDraft.storageFailed && !busy);
  function change(next: OperationInput) {
    editorDraft.update(normalizeTransitOperation(next));
    setError("");
  }
  function discard() {
    if (!window.confirm("작성 중인 초안을 버리고 돌아갈까요?")) return;
    editorDraft.discard();
    router.push(existing ? "/records/" + existing.id : "/");
  }
  const editor = { value, change, book, id: existing?.id };
  const cancelExpense = book.expenses.find(e => e.id === value.sourceId);
  const cancelRemaining = cancelExpense ? remainingCardAmount(cancelExpense, book.operations.filter(o => o.id !== existing?.id)) : null;
  const cancelStatements = kind === "cancel" ? book.operations.filter(op => op.kind === "statement" && op.selected.some(rowId => statementRowMatchesExpense(rowId, value.sourceId))) : [];
  const unpaidStatement = !existing && cancelStatements.find(op => !op.payment && !op.preWithdrawalCancelled?.some(rowId => statementRowMatchesExpense(rowId, value.sourceId)));
  const billedInstallment = !!cancelExpense?.installmentMonths && cancelStatements.some(op => op.verified);
  const hasInstallmentPayment = !!cancelExpense?.installmentMonths && cancelStatements.some(op => op.verified && op.payment);
  const settlingInstallment = !!cancelExpense?.installmentMonths && value.cancelRoute !== "exclude";
  const refundable = kind === "cancel" && cancelExpense?.installmentMonths ? installmentRefundableAmount(cancelExpense, book.operations, existing?.id, value.date) : 0;
  if (kind === "statement" && android) return <p className="rounded-xl bg-secondary/50 p-4 text-sm">카드 명세서 작성과 검산은 웹의 카드 관리에서 할 수 있어요.</p>;
  if (kind === "cancel" && !existing && !editorDraft.pending && cancelExpense && cancelled(cancelExpense.id, book.operations) && refundable <= 0) {
    return <p className="rounded-xl bg-secondary/50 p-4 text-sm">
      {cancelExpense.title} 매출은 이미 전액 취소됐어요.{" "}
      <Link className="font-medium text-primary underline" href={`/transactions/${cancelExpense.id}`}>원거래 보기</Link>
    </p>;
  }
  return (
    <>
      <header className="mb-7">
        <Link href="/" className="text-sm text-muted-foreground">
          ← 장부로
        </Link>
        <h1 className="mt-5 text-3xl font-bold">
          {operationLabels[kind]} {existing ? "수정" : "기록"}
        </h1>
        <p className="mt-3 text-sm text-muted-foreground">
          실제 달력 날짜·시각을 입력하세요. 05시 전 기록은 전날의 하루 내역에 표시돼요.
        </p>
      </header>
      <form
        noValidate
        onSubmit={async (event) => {
          event.preventDefault();
          if (submitting.current) return;
          let attempt = editorDraft.pending;
          if (!attempt) {
            const submitter = (event.nativeEvent as SubmitEvent).submitter;
            const unverified = kind === "statement" && submitter instanceof HTMLButtonElement && submitter.value === "draft";
            const parsed = operationInputSchema.safeParse(normalizeTransitOperation(
              unverified ? { ...value, verified: false, payment: null } : kind === "cancel" && value.cancelScope === "full" && !settlingInstallment ? { ...value, amount: String(cancelRemaining ?? 0) } : value,
            ));
            if (!parsed.success) {
              setError(parsed.error.issues.map((issue) => issue.message).slice(0, 3).join(" "));
              return;
            }
            attempt = editorDraft.begin(parsed.data);
          }
          submitting.current = true;
          setBusy(true);
          setError("");
          try {
            await mutate(
              operationsKey,
              saveOperation(attempt.id, attempt.payload, attempt.revision),
              { revalidate: false },
            );
            editorDraft.complete(attempt);
            if (kind === "cancel") void mutate(ledgerKey).catch(() => {});
            router.push(kind === "cancel" && attempt.payload.cancelScope === "full" && attempt.payload.cancelRoute === "exclude" ? "/cards" : `/records/${attempt.id}?saved=1`);
          } catch (cause) {
            editorDraft.reject(attempt, cause);
            setError(
              cause instanceof Error ? cause.message : "저장하지 못했어요.",
            );
          } finally {
            submitting.current = false;
            setBusy(false);
          }
        }}
      >
        <fieldset disabled={busy} className="space-y-6">
          <fieldset disabled={Boolean(editorDraft.pending)} className="space-y-6">
          <section className="book-sheet space-y-5 rounded-3xl bg-card p-5 sm:p-8">
            <Field label="기록 이름">
              <input lang="ko" inputMode="text"
                className="form-control"
                value={value.title}
                maxLength={120}
                onChange={(e) => change({ ...value, title: e.target.value })}
              />
            </Field>
            {kind !== "template" ? (
              <div className="grid gap-4 sm:grid-cols-2">
                {kind === "transit" && value.journey !== undefined ? <Field label="이용일"><input type="date" className="form-control" value={value.date} onChange={e => change(changeOperationDate(value, e.target.value))} /></Field> : <DateTimeFields
                  date={value.date}
                  time={value.time}
                  onDate={(date) => change(changeOperationDate(value, date))}
                  onTime={(time) => change({ ...value, time })}
                />}
                {kind === "transit" && value.journey !== undefined ? <p className="self-end pb-3 text-sm font-semibold">교통비 합계 {formatMoney(value.amount, "KRW")} · 운임에서 자동 계산</p> : kind === "toll-payment" ? <p className="self-end pb-3 text-sm font-semibold" aria-live="polite">출금 합계 {formatMoney(value.amount, "KRW")} · 체크한 이용에서 자동 계산</p> : kind !== "transfer" && kind !== "cancel" ? (
                  <MoneyField
                    label={
                      kind === "statement"
                        ? "명세서 청구 총액 · 원"
                        : kind === "recovery" ? "실제 수령액" : "실제 총액"
                    }
                    value={value.amount}
                    onChange={(amount) => change({ ...value, amount })}
                  />
                ) : null}
                {kind === "income" ? <Field label="수입 종류"><select className="form-control" value={value.incomeCategory} onChange={e => change({ ...value, incomeCategory: e.target.value as OperationInput["incomeCategory"] })}>{Object.entries(incomeCategories).map(([key, category]) => <option key={key} value={key}>{category.label}</option>)}</select>{value.incomeCategory === "loan" ? <p className="mt-2 text-xs leading-6 text-primary">대출금 입금은 자산 원장에 반영하고 수입 집계에서 제외해요.</p> : null}</Field> : null}
                {["income", "recovery"].includes(kind) ? (
                  <Field label="통화">
                    <select
                      className="form-control"
                      value={value.currency}
                      onChange={(e) =>
                        change({
                          ...value,
                          currency: e.target.value as Currency,
                          assetId: "",
                        })
                      }
                    >
                      {Object.entries(currencies).map(([key, c]) => (
                        <option key={key} value={key}>
                          {c.label}
                        </option>
                      ))}
                    </select>
                  </Field>
                ) : null}
                {["income", "recovery", "insurance", "toll-payment"].includes(
                  kind,
                ) ? (
                  <AssetSelect
                    label={kind === "toll-payment" ? "출금 자산" : "입금 자산"}
                    value={value.assetId}
                    onChange={(assetId) => change({ ...value, assetId })}
                    currency={value.currency}
                    book={book}
                  />
                ) : null}
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">
                원거래의 명세를 보관해요. 불러올 때 새 날짜로 시작하며 저장
                전까지 거래가 생기지 않아요.
              </p>
            )}
          </section>
          <section className="book-sheet space-y-6 rounded-3xl bg-card p-5 sm:p-8">
            {kind === "transfer" ? <TransferEditor {...editor} /> : null}
            {kind === "transit" && value.journey !== undefined ? <TransitEditor {...editor} /> : null}
            {(kind === "transit" && value.journey === undefined) || kind === "toll" ? (
              <JourneyEditor {...editor} />
            ) : null}
            {["recovery", "insurance", "toll-payment"].includes(kind) ? (
              <AllocationEditor {...editor} />
            ) : null}
            {kind === "statement" ? <StatementEditor {...editor} /> : null}
            {kind === "cancel" ? (
              <div className="space-y-5">
                <Field label="취소할 카드 거래">
                  <select
                    className="form-control"
                    value={value.sourceId}
                    disabled={!!existing}
                    onChange={(e) => {
                      const item = book.expenses.find(
                        (x) => x.id === e.target.value,
                      );
                      change({ ...value, ...cancellationDefaults(item, book.operations, value.date || date) });
                    }}
                  >
                    <option value="">원거래 선택</option>
                    {book.expenses
                      .filter(e => e.paymentKind === "card" && (existing?.sourceId === e.id || !cancelled(e.id, book.operations) || (e.installmentMonths && installmentRefundableAmount(e, book.operations) > 0)))
                      .map((e) => (
                        <option key={e.id} value={e.id}>
                          {e.title} · {e.paymentMethod}
                        </option>
                      ))}
                  </select>
                </Field>
                <Field label="취소 범위">
                  <select className="form-control" value={value.cancelScope ?? "full"} disabled={!!existing} onChange={e => change({ ...value, cancelScope: e.target.value as "full" | "partial", amount: String(cancelRemaining ?? 0) })}>
                    <option value="full">{billedInstallment ? "할부 구매 전체 취소" : "전액 취소 · 남은 금액 전체"}</option>
                    <option value="partial" disabled={billedInstallment}>부분 취소</option>
                  </select>
                </Field>
                {settlingInstallment ? <>
                  <p className="text-sm text-muted-foreground">기납부 할부금 중 환급 기록 가능액 {formatMoney(String(refundable), "KRW")}</p>
                  <MoneyField label={value.cancelRoute === "credit" ? "취소전표에 실린 기납부 할부금 · 원" : "돌려받을 기납부 할부금 · 원"} value={value.amount} onChange={amount => change({ ...value, amount })} />
                  <p className="text-xs text-muted-foreground">구매 전체를 취소하고 남은 할부 청구를 중단해요. 이미 낸 금액 중 카드사가 이번에 돌려주는 금액만 적어 주세요.</p>
                </> : <p className="text-sm text-muted-foreground">취소 가능 금액 {cancelRemaining === null ? "원화 확정 필요" : formatMoney(String(cancelRemaining), "KRW")}</p>}
                {value.cancelScope === "partial" ? <MoneyField label="취소금액 (원)" value={value.amount} onChange={amount => change({ ...value, amount })} /> : null}
                {value.cancelScope === "partial" && cancelExpense?.shared ? <p className="text-xs text-muted-foreground">공동 지출의 소비 차감은 기존 본인 부담 비율을 적용해요. 이미 회수한 분담금은 자동으로 반환하지 않아요.</p> : null}
                <Field label="취소금 처리">
                  <select
                    className="form-control"
                    value={value.cancelRoute}
                    disabled={!!existing}
                    onChange={(e) =>
                      change({
                        ...value,
                        cancelRoute: e.target
                          .value as OperationInput["cancelRoute"],
                        payment: null,
                      })
                    }
                  >
                    <option value="exclude" disabled={billedInstallment}>
                      대금 출금 전 · 명세서 청구에서 제외
                    </option>
                    <option value="credit" disabled={!!cancelExpense?.installmentMonths && !hasInstallmentPayment}>
                      납부 후 · 다음 명세서에서 차감
                    </option>
                    <option value="refund" disabled={!!cancelExpense?.installmentMonths && !hasInstallmentPayment}>납부 후 · 계좌로 환급</option>
                  </select>
                </Field>
                {value.cancelRoute === "credit" ? (
                  <Field label="취소전표 반영 월">
                    <input
                      type="month"
                      className="form-control"
                      value={value.month}
                      onChange={(e) =>
                        change({ ...value, month: e.target.value })
                      }
                    />
                  </Field>
                ) : null}
                {value.cancelRoute === "refund" ? (
                  <PaymentEditor {...editor} />
                ) : null}
                {unpaidStatement && (value.cancelRoute === "exclude" || billedInstallment) && (
                  <p className="rounded-xl bg-secondary/50 p-3 text-sm">
                    발행된 명세서에 남아 있는 매출이 출금 전에 전액 취소됐나요?{" "}
                    <Link className="font-medium text-primary underline" href={`/records/${unpaidStatement.id}/edit`}>명세서에서 매출취소 체크하기</Link>
                  </p>
                )}
                <p className="text-xs leading-6 text-muted-foreground">
                  명세서 청구에서 전액 제외하면 원지출을 삭제해요. 부분 취소와 출금 후 취소는 원래 날짜의 소비에서 차감해요. 출금 후에는 실제 처리에 맞춰 다음 명세서 차감이나 계좌 환급을 선택해 주세요.
                </p>
              </div>
            ) : null}
            {kind === "template" ? (
              <Field label="저장할 원거래">
                <select
                  className="form-control"
                  value={value.sourceId}
                  onChange={(e) => {
                    const item = book.expenses.find(
                      (x) => x.id === e.target.value,
                    );
                    change({
                      ...value,
                      sourceId: e.target.value,
                      template: item ? expenseInputSchema.parse(item) : null,
                    });
                  }}
                >
                  <option value="">거래 선택</option>
                  {book.expenses.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.title}
                    </option>
                  ))}
                </select>
              </Field>
            ) : null}
            <Field label="메모">
              <textarea lang="ko" inputMode="text"
                className="form-control min-h-24"
                maxLength={2000}
                value={value.memo}
                onChange={(e) => change({ ...value, memo: e.target.value })}
              />
            </Field>
          </section>
          </fieldset>
          <EditorDraftNotice pending={Boolean(editorDraft.pending) && !busy} storageFailed={editorDraft.storageFailed} />
          {error ? (
            <p
              role="alert"
              className="rounded-xl bg-red-50 p-4 text-sm text-red-800"
            >
              {error}
            </p>
          ) : null}
          {kind === "statement" && !value.payment ? <p className="text-sm text-muted-foreground">금액이 맞지 않거나 대조가 덜 끝나도 임시저장할 수 있어요. 저장한 내역은 카드 관리에서 이어서 대조하세요.</p> : null}
          <div className="flex flex-wrap justify-end gap-3">
            {editorDraft.dirty && !editorDraft.pending ? <Button type="button" variant="ghost" onClick={discard}>초안 버리기</Button> : null}
            {!editorDraft.pending && kind === "statement" && !value.payment && !existing?.payment ? <Button type="submit" name="intent" value="draft" variant="outline">{busy ? "저장 중…" : "임시저장"}</Button> : null}
            <Button type="submit" disabled={!editorDraft.pending && ((kind === "statement" && !value.verified) || (billedInstallment && value.cancelRoute === "exclude"))}>{busy ? "저장 중…" : editorDraft.pending ? "저장 결과 다시 확인" : kind === "cancel" && value.cancelScope === "full" && value.cancelRoute === "exclude" ? "전액 취소 · 지출 삭제" : kind === "statement" ? value.payment ? "납부 저장" : "검산 완료 저장" : "기록 저장"}</Button>
          </div>
        </fieldset>
      </form>
    </>
  );
}
