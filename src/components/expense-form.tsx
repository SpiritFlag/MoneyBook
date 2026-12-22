"use client";
import { useCurrencies } from "@/lib/use-currencies";
import { TimeInput } from "./time-input";
import { toLocalDraft, toSeoulExpense, type ExpenseTimeDraft } from "@/lib/expense-time";
import { ExpenseZoneField, previewLocalTime, TimePreview } from "./expense-zone-field";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, Check, Save } from "lucide-react";
import { useSWRConfig } from "swr";
import { Button } from "@/components/ui/button";
import { DemoNotice } from "@/components/ledger-state";
import { EditorDraftNotice, Field, FormSection } from "@/components/form-fields";
import { ReceiptEditor } from "@/components/receipt-editor";
import { ReceiptSummary } from "@/components/receipt-summary";
import { changeExpenseDate, changeExpenseTime, followsPaymentDate, followsPaymentTime, categories, expenseInputSchema, newExpense, consumptionKrw, consumptionMinor, hasLoanPrincipal, toMinor, type Currency, type Expense, type ExpenseInput } from "@/lib/expense";
import { useCards } from "@/lib/use-cards";
import Link from "next/link";
import { availableForEntry, expenseWithAvailableAssets } from "@/lib/entry-assets";
import { useAssets } from "@/lib/use-assets";
import { valueInWon, type Asset } from "@/lib/asset";
import { ExpenseConnections } from "./expense-connections";
import { TopupEditor } from "./topup-editor";
import { operationsKey } from "@/lib/use-operations";
import { ledgerKey, saveExpense } from "@/lib/use-expenses";
import { useEditorDraft } from "@/lib/use-editor-draft";
import { useUnsavedChanges } from "@/lib/use-unsaved-changes";
import { expenseDraftsKey, fetchExpenseDrafts, finalizeDraft, isDraftConflict, updateDraft, type ExpenseDraft } from "./expense-drafts";

export function ExpenseForm({ date, existing, initialAsset, initialDraft, hasVerifiedBill = false, draftScope, serverDraft }: { date: string; existing?: Expense; initialAsset?: Asset; initialDraft?: ExpenseInput; hasVerifiedBill?: boolean; draftScope?: string; serverDraft?: ExpenseDraft }) {
  const currencyDefinitions = useCurrencies();
  const { currencyInfo, formatMoney, formatMinor } = currencyDefinitions;
  const currencies = currencyDefinitions.options;
  const { mutate } = useSWRConfig();
  const router = useRouter();
  const assets = useAssets();
  const cards = useCards();
  const editorDraft = useEditorDraft<ExpenseTimeDraft, ExpenseInput>(
    JSON.stringify(["expense", existing?.id ?? null, existing ? null : draftScope ?? date]),
    () => serverDraft ? structuredClone(serverDraft.expense) : toLocalDraft(existing ? structuredClone(existing) : initialDraft ? structuredClone(initialDraft) : initialAsset ? { ...newExpense(date), assetId: initialAsset.id, paymentKind: initialAsset.kind, paymentMethod: initialAsset.name, currency: initialAsset.currency, receiptCurrency: initialAsset.currency } : newExpense(date)),
    existing ?? serverDraft,
    Boolean(serverDraft),
  );
  const draft = editorDraft.value;
  const value: ExpenseTimeDraft = expenseWithAvailableAssets(draft, assets.data ?? [], cards.data ?? [], existing);
  const paymentZone = value.paymentTimeZone ?? "Asia/Seoul";
  const linkedTime = followsPaymentTime(value);
  const useZone = linkedTime ? paymentZone : value.useTimeZone ?? "Asia/Seoul";
  const paymentPreview = previewLocalTime(value.paymentDate, value.time, paymentZone);
  const usePreview = value.useKind === "period" ? null : linkedTime && value.useDate === value.paymentDate
    ? paymentPreview : previewLocalTime(value.useDate, value.useTime, useZone);
  const paymentAssets = (assets.data ?? []).filter(asset => asset.currency === value.currency && availableForEntry(asset, value.assetId));
  const paymentCards = (cards.data ?? []).filter(card => card.kind === "debit" && assets.data?.some(asset => asset.id === card.assetId && asset.currency === value.currency && (!asset.hidden || card.id === value.debitCardId)));
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [conflict, setConflict] = useState(false);
  // Restoring a local edit must keep the revision it was started from.
  const stale = serverDraft && !editorDraft.pending && serverDraft.revision !== editorDraft.revision;
  const amountMissing = serverDraft && toMinor(value.paidAmount, value.currency) === null;
  const submitting = useRef(false);
  useUnsavedChanges(editorDraft.dirty && (!serverDraft || editorDraft.storageFailed) && !busy);
  const errorRef = useRef<HTMLDivElement>(null);
  function change(next: ExpenseTimeDraft) {
    if (next.paymentKind !== "card" && next.installmentMonths !== undefined) next = { ...next, installmentMonths: undefined };
    if (next.useKind === "once") next = { ...next, monthlyRecurring: false };
    if (next.useKind === "period") next = { ...next, useTime: null, useTimeFollowsPayment: false, useTimeZone: undefined };
    else if (followsPaymentTime(next)) next = { ...next, useTimeZone: next.paymentTimeZone };
    const definition = currencyDefinitions.data?.find(c => c.code === next.currency);
    if (definition) {
      const amount = toMinor(next.paidAmount, next.currency);
      const won = amount === null ? null : valueInWon(amount, next.currency, definition.fixedRate);
      next = { ...next, krwAmount: won === null ? null : String(won), valuationRate: definition.fixedRate, valuationSource: "재화 고정 환율" };
    }
    editorDraft.update(next);
    setConflict(false);
    setError("");
  }
  function field<K extends keyof ExpenseInput>(key: K, next: ExpenseInput[K]) {
    if ((key === "time" || key === "useTime") && (typeof next === "string" || next === null)) {
      change(changeExpenseTime(value, key, next));
    } else {
      change((key === "paymentDate" || key === "useDate") && typeof next === "string" ? changeExpenseDate(value, key, next) : { ...value, [key]: next });
    }
  }
  useEffect(() => { if (error) errorRef.current?.focus(); }, [error]);
  function cancel() {
    if (busy) return;
    if (!editorDraft.pending) {
      if (editorDraft.dirty && !window.confirm(serverDraft ? "이 기기에서 수정한 내용을 버리고 돌아갈까요? 서버에 저장한 초안은 남아 있어요." : "작성 중인 초안을 버리고 돌아갈까요?")) return;
      editorDraft.discard();
    }
    router.push(serverDraft ? "/review" : existing ? `/transactions/${existing.id}` : `/?date=${date}`);
  }
  async function saveAsDraft() {
    if (!serverDraft || submitting.current || editorDraft.pending || stale) return;
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      const saved = await updateDraft({ id: serverDraft.id, revision: serverDraft.revision, expense: value });
      editorDraft.discard();
      void mutate<ExpenseDraft[]>(expenseDraftsKey, drafts => [saved, ...(drafts ?? []).filter(item => item.id !== saved.id)], { revalidate: false });
      router.replace("/review");
    } catch (cause) {
      setConflict(isDraftConflict(cause));
      setError(cause instanceof Error ? cause.message : "초안을 저장하지 못했어요.");
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }
  async function reloadDraft() {
    if (!window.confirm("이 기기에서 수정한 내용을 버리고 최신 초안을 불러올까요?")) return;
    setBusy(true);
    try {
      await mutate(expenseDraftsKey, fetchExpenseDrafts(), { revalidate: false });
      void mutate(ledgerKey).catch(() => {});
      editorDraft.discard();
      setConflict(false);
      setError("");
    } catch {
      setError("최신 초안을 불러오지 못했어요. 다시 시도해 주세요.");
    } finally {
      setBusy(false);
    }
  }
  const card = value.paymentKind === "card";
  const installmentTermsLocked = hasVerifiedBill && existing?.installmentMonths !== undefined;
  const fixedCurrency = currencyDefinitions.data?.find(c => c.code === value.currency);
  const personalKrw = consumptionKrw(value);
  return <>
    <header className="mb-7 flex flex-wrap items-center justify-between gap-3">
      <div>
        <Button type="button" variant="ghost" size="sm" className="mb-3 -ml-3 text-muted-foreground" onClick={cancel}><ArrowLeft size={16} />{serverDraft ? "정리할 일로" : existing ? "상세로 돌아가기" : "일일 내역으로"}</Button>
        <h1 className="text-3xl font-bold tracking-tight">{serverDraft ? "지출 초안 이어 쓰기" : existing ? "지출 수정" : "지출 기록"}</h1>
        <p className="mt-2 text-sm text-muted-foreground">{serverDraft ? "초안으로 저장하면 다른 기기에서도 이어 쓸 수 있어요. 지출로 확정할 때 장부에 반영돼요." : "결제한 총액부터, 기억나는 이야기까지."}</p>
      </div>
      <span className="demo-badge">{serverDraft ? "MCP 작성" : "나의 장부"}</span>
    </header>
    {serverDraft && serverDraft.issues.length > 0 && <div className="mb-5 rounded-2xl bg-secondary p-5 text-sm leading-6">
      <h2 className="font-medium">불러온 초안에서 확인할 내용</h2>
      <ul className="mt-2 list-disc pl-5">{serverDraft.issues.map((issue, index) => <li key={index}>{issue}</li>)}</ul>
    </div>}
    <form noValidate onSubmit={async (event) => {
      event.preventDefault();
      if (submitting.current || stale) return;
      let attempt = editorDraft.pending;
      if (!attempt) {
        let expense: ExpenseInput;
        try {
          expense = toSeoulExpense(value);
        } catch (cause) {
          setError(cause instanceof Error ? cause.message : "현지 일시와 시간대를 확인해 주세요.");
          return;
        }
        const parsed = expenseInputSchema.safeParse(expense);
        if (!parsed.success) { setError([...new Set(parsed.error.issues.map((issue) => issue.message))].slice(0, 4).join(" ")); return; }
        attempt = editorDraft.begin(parsed.data);
      }
      submitting.current = true;
      setBusy(true);
      setError("");
      try {
        const save = serverDraft
          ? finalizeDraft({ id: serverDraft.id, revision: attempt.revision ?? serverDraft.revision, expense: attempt.payload })
          : saveExpense(attempt.id, attempt.payload, attempt.revision);
        await mutate(ledgerKey, save, { revalidate: false, populateCache: true });
        editorDraft.complete(attempt);
        void mutate(operationsKey).catch(() => {});
        if (serverDraft) {
          void mutate<ExpenseDraft[]>(expenseDraftsKey, drafts => drafts?.filter(item => item.id !== serverDraft.id), { revalidate: false });
          router.replace(`/transactions/${serverDraft.id}?saved=1`);
        } else router.push(`/transactions/${attempt.id}?saved=1`);
      } catch (cause) {
        editorDraft.reject(attempt, cause);
        if (serverDraft) setConflict(isDraftConflict(cause));
        setError(cause instanceof Error ? cause.message : "저장하지 못했어요.");
      }
      finally { submitting.current = false; setBusy(false); }
    }}>
      <fieldset disabled={busy} className="grid min-w-0 gap-6 xl:grid-cols-[minmax(0,1fr)_17rem]">
        <fieldset disabled={Boolean(editorDraft.pending)} className="min-w-0 space-y-5">
          <FormSection number="01" title="실제 결제">
            <div className="mb-6 flex flex-wrap gap-2">{(["once", "period"] as const).map((kind) => <Button type="button" key={kind} variant={value.useKind === kind ? "secondary" : "ghost"} aria-pressed={value.useKind === kind} onClick={() => change({ ...value, useKind: kind, ...(kind === "once" && value.useKind === "period" ? { useTime: value.time, useTimeFollowsPayment: true } : {}) })}>{value.useKind === kind ? <Check size={14} /> : null}{kind === "once" ? "일회성 이용" : "기간형 이용"}</Button>)}</div>
            {value.useKind === "period" ? <label className="mb-5 flex items-center gap-2 text-sm"><input type="checkbox" checked={value.monthlyRecurring ?? false} onChange={e => field("monthlyRecurring", e.target.checked)} />매월 반복<span className="text-xs text-muted-foreground">반복 거래 관리에 표시해요</span></label> : null}
            <div className="grid gap-4 sm:grid-cols-[1fr_10rem]">
              <Field label={card ? "카드 승인금액" : "실제 결제 총액"} hint="명세를 바꿔도 이 금액은 자동으로 바뀌지 않아요."><input autoFocus={!serverDraft} disabled={installmentTermsLocked} className="form-control amount-input" inputMode="decimal" value={value.paidAmount} placeholder="0" onChange={(e) => field("paidAmount", e.target.value)} /></Field>
              <Field label="결제 통화·재화"><select className="form-control" disabled={installmentTermsLocked} value={value.currency} onChange={(e) => { const currency = e.target.value as Currency; change({ ...value, currency, assetId: null, debitCardId: null, topup: null, krwAmount: null, valuationRate: null, valuationSource: null, paymentMethod: value.assetId ? "" : value.paymentMethod, receiptCurrency: value.receiptCurrency === value.currency ? currency : value.receiptCurrency }); }}>{Object.entries(currencies).map(([key, item]) => <option key={key} value={key}>{item.label}</option>)}</select></Field>
            </div>
            <div className="mt-5 grid gap-4 sm:grid-cols-[1fr_10rem]"><Field label="거래명"><input lang="ko" inputMode="text" className="form-control" maxLength={120} placeholder="어디에 쓴 돈인가요?" value={value.title} onChange={(e) => field("title", e.target.value)} /></Field><Field label="카테고리"><select className="form-control" value={value.category} onChange={(e) => { const category = e.target.value as ExpenseInput["category"]; change({ ...value, category, items: category === "mixed" ? value.items.map(item => ({ ...item, category: item.category ?? (value.category === "mixed" ? undefined : value.category) })) : value.items }); }}>{Object.entries(categories).map(([key, item]) => <option key={key} value={key}>{item.label}</option>)}</select></Field></div>
          </FormSection>
          <FormSection number="02" title="결제수단과 날짜">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="결제 방식"><select className="form-control" disabled={installmentTermsLocked} value={value.paymentKind} onChange={(e) => change({ ...value, paymentKind: e.target.value as ExpenseInput["paymentKind"], assetId: null, debitCardId: null, topup: null, paymentMethod: value.assetId ? "" : value.paymentMethod })}><option value="card">신용카드 승인</option><option value="debit">체크카드</option><option value="account">계좌·이체</option><option value="cash">현금</option><option value="stored">충전 잔액·재화</option><option value="transport">교통카드</option><option value="receivable">미수금</option></select></Field>
              <Field label={card ? "카드 이름" : value.paymentKind === "debit" ? "체크카드" : "사용 자산"} hint={card ? "신용카드 승인은 자산에서 즉시 출금하지 않아요." : "같은 종류·통화의 자산을 선택하면 원장에 전체 결제액을 반영해요."}>
                {card ? <><select className="form-control" disabled={installmentTermsLocked || !cards.data || !!cards.error} value={value.paymentMethod} onChange={e => field("paymentMethod", e.target.value)}><option value="">신용카드 선택</option>{value.paymentMethod && !cards.data?.some(c => c.kind === "credit" && c.name === value.paymentMethod) ? <option value={value.paymentMethod}>{value.paymentMethod} · 기존 기록</option> : null}{cards.data?.filter(c => c.kind === "credit").map(c => <option key={c.id} value={c.name}>{c.name}{c.issuer ? ` · ${c.issuer}` : ""}</option>)}</select>{cards.error ? <button type="button" className="mt-2 text-xs text-red-700" onClick={() => void cards.mutate()}>카드 목록을 불러오지 못했어요 · 다시 시도</button> : null}<Link href="/cards/new" className="mt-2 inline-block text-xs font-medium text-primary">+ 신용카드 추가</Link></> : value.paymentKind === "debit" ? <><select className="form-control" disabled={!cards.data || !assets.data || !!cards.error || !!assets.error} value={value.debitCardId ?? ""} onChange={e => { const selected = cards.data?.find(c => c.id === e.target.value); const account = assets.data?.find(a => a.id === selected?.assetId); change({ ...value, debitCardId: selected?.id ?? null, assetId: account?.id ?? null, paymentMethod: selected?.name ?? "", topup: null }); }}><option value="">체크카드 선택</option>{paymentCards.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select>{value.debitCardId ? <p className="mt-2 text-xs text-muted-foreground">출금 계좌: {assets.data?.find(a => a.id === value.assetId)?.name ?? "계좌 확인 필요"}</p> : null}{cards.error || assets.error ? <button type="button" className="mt-2 text-xs text-destructive" onClick={() => { void cards.mutate(); void assets.mutate(); }}>체크카드·계좌 목록 다시 불러오기</button> : null}<Link href="/cards/new" className="mt-2 inline-block text-xs font-medium text-primary">+ 체크카드 추가</Link></> : <select className="form-control" disabled={!assets.data || !!assets.error} value={value.assetId ?? ""} onChange={(e) => { const asset = assets.data?.find((a) => a.id === e.target.value); change({ ...value, assetId: asset?.id ?? null, topup: null, paymentMethod: asset?.name ?? "" }); }}><option value="">자산 연결 없이 기록</option>{paymentAssets.filter(asset => asset.kind === value.paymentKind).map(asset => <option key={asset.id} value={asset.id} disabled={asset.hidden}>{asset.name}{asset.hidden ? " · 숨김" : ""}</option>)}</select>}
              </Field>
              {card && <div className="grid gap-4 sm:col-span-2 sm:grid-cols-2">
                <Field label="신용카드 결제 구분">
                  <select className="form-control" disabled={hasVerifiedBill} value={value.installmentMonths === undefined ? "single" : "installment"} onChange={e => field("installmentMonths", e.target.value === "installment" ? 3 : undefined)}>
                    <option value="single">일시불</option>
                    <option value="installment">무이자 할부</option>
                  </select>
                </Field>
                {value.installmentMonths !== undefined && <Field label="할부 개월 수" hint={installmentTermsLocked ? "이미 검산한 회차가 있어 승인금액·카드·개월 수가 확정됐어요." : "승인금액에는 구매 총액을 적고, 각 회차는 카드 명세서에서 확인해요."}>
                  <input className="form-control" type="number" inputMode="numeric" min={2} max={600} step={1} disabled={installmentTermsLocked} value={value.installmentMonths || ""} onChange={e => field("installmentMonths", e.target.valueAsNumber || 0)} />
                </Field>}
              </div>}
              {!card && !value.assetId ? <Field label="결제수단 이름" hint="자산을 연결하지 않으면 잔액과 원장에는 반영되지 않아요."><input lang="ko" inputMode="text" className="form-control" placeholder="예: 예시 계좌" value={value.paymentMethod} onChange={(e) => field("paymentMethod", e.target.value)} /></Field> : null}
              {!card && assets.error ? <p role="alert" className="text-sm text-destructive">자산을 불러오지 못했어요. <button type="button" className="underline" onClick={() => { void assets.mutate(); }}>다시 불러오기</button></p> : null}
              <Field label={card ? "승인일" : "결제일"}><input className="form-control" type="date" min="1900-01-01" max="9999-12-31" value={value.paymentDate} onChange={(e) => field("paymentDate", e.target.value)} /></Field>
              <Field label={card ? "승인 시각 (선택)" : "결제 시각 (선택)"} hint="모르면 비워 두세요. 시각 미확인으로 남겨요."><TimeInput value={value.time} onChange={time => field("time", time)} /></Field>
              <ExpenseZoneField label={card ? "승인 시간대" : "결제 시간대"} zone={paymentZone} preview={paymentPreview}
                onChange={paymentTimeZone => change({ ...value, paymentTimeZone })} />
              <Field label={value.useKind === "period" ? "이용 시작일" : "이용일"} hint={followsPaymentDate(value) ? "결제일을 따라가요. 직접 바꾸면 별도 이용일로 유지돼요." : "직접 지정한 이용일이에요. 결제일을 바꿔도 유지돼요."}><input className="form-control" type="date" min="1900-01-01" max="9999-12-31" value={value.useDate} onChange={(e) => field("useDate", e.target.value)} /></Field>
              {value.useKind === "once" && <>
                <div className="min-w-0 space-y-3">
                  <label className="flex items-center gap-2 text-sm">
                    <input type="checkbox" checked={!linkedTime} onChange={e => change({
                      ...value, useTimeFollowsPayment: !e.target.checked,
                      useTime: e.target.checked ? value.useTime : value.time, useTimeZone: paymentZone,
                    })} />
                    이용 시각·시간대를 따로 입력
                  </label>
                  {linkedTime ? <>
                    <p className="text-xs leading-5 text-muted-foreground">{value.time === null ? "결제와 같은 시간대에 시각 미확인으로 남겨요." : `결제 시각 ${value.time}과 시간대를 따라가요.`}</p>
                    {value.useDate !== value.paymentDate && <TimePreview preview={usePreview} zone={useZone} />}
                  </> : <Field label="이용 시각 (선택)" hint="일일 내역을 정렬할 시각이에요. 모르면 비워 두세요."><TimeInput value={value.useTime} onChange={time => field("useTime", time)} /></Field>}
                </div>
                {!linkedTime && <ExpenseZoneField label="이용 시간대" zone={useZone} preview={usePreview}
                  onChange={useTimeZone => change({ ...value, useTimeZone })} />}
              </>}
              {value.useKind === "period" ? <Field label="이용 종료일"><input className="form-control" type="date" min={value.useDate} max="9999-12-31" value={value.useEnd ?? ""} onChange={(e) => field("useEnd", e.target.value || null)} /></Field> : <div className="flex items-end"><Button type="button" variant="ghost" className="text-primary" onClick={() => change({ ...value, useDate: value.paymentDate, useDateFollowsPayment: true })}>결제일과 같게 · 자동 연결</Button></div>}
            </div>
            {value.useKind === "period" ? <div className="mt-5"><Field label="월간 소비 반영"><select className="form-control" value={value.allocation} onChange={(e) => field("allocation", e.target.value as ExpenseInput["allocation"])}><option value="start">시작월에 전액</option><option value="period-months">이용 시작일 기준으로 매월 균등 배분</option><option value="annual">연간 결제 · 12개월 배분</option></select></Field><p className="mt-3 text-xs leading-5 text-muted-foreground">기간형 이용은 월간 정기지출에 반영해요. {value.allocation === "period-months" && "매달 이용 시작일과 같은 날짜까지 이용하면 그달도 포함해요. 해당 날짜가 없는 달만 말일을 기준으로 해요. "}{value.allocation !== "start" && "원 단위 나머지는 첫 달에 더해요."}</p></div> : null}
          </FormSection>
          {!card && assets.data ? <TopupEditor value={value} paymentDateInSeoul={paymentPreview?.seoul?.date} change={change} assets={assets.data} cards={cards.data ?? []} fixedRate={fixedCurrency?.fixedRate} /> : null}
          <FormSection number="03" title="상품과 명세" description="확인한 내용만 채워도 괜찮아요. 할인은 해당 상품 아래에, 전체 할인·가산은 따로 기록해요."><ReceiptEditor value={value} onChange={change} disabled={busy || Boolean(editorDraft.pending)} /></FormSection>
          <FormSection number="04" title="내가 부담한 금액">
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={value.shared} onChange={(e) => change({ ...value, shared: e.target.checked, ownAmount: e.target.checked ? value.ownAmount ?? (value.paidAmount || "0") : null })} />다른 사람과 비용을 나눴어요</label>
            {value.shared ? <div className="mt-4"><Field label="본인 부담액" hint="결제 전체액은 유지하고 내 몫만 소비로 반영해요."><input className="form-control" inputMode="decimal" value={value.ownAmount ?? ""} onChange={(e) => field("ownAmount", e.target.value)} /></Field></div> : null}
            {fixedCurrency ? <p className="mt-5 rounded-xl bg-secondary/50 p-4 text-sm">재화 고정 환율 · 1 {currencyInfo(value.currency).unit} = {fixedCurrency.fixedRate}원 · 원화 소비는 자동 계산해요.</p> : value.currency !== "KRW" ? <div className="mt-5"><Field label={card ? "확정 원화 청구액 (선택)" : "확정 원화 평가액 (선택)"} hint="실제 결제 전체액의 원화 금액이에요. 모르면 비워 두고 나중에 수정하세요. 임의 환율로 합산하지 않아요."><input className="form-control" inputMode="numeric" disabled={installmentTermsLocked} value={value.krwAmount ?? ""} placeholder="원화 미확정" onChange={(e) => field("krwAmount", e.target.value || null)} /></Field></div> : null}
          </FormSection>
          <ExpenseConnections value={value} change={change} id={existing?.id} />
          <FormSection number="05" title="메모"><Field label="기억해 둘 내용 (선택)"><textarea lang="ko" inputMode="text" className="form-control min-h-24 resize-y" maxLength={2000} placeholder="영수증에서 확인할 내용이나 거래의 맥락을 남겨보세요." value={value.memo} onChange={(e) => field("memo", e.target.value)} /></Field></FormSection>
        </fieldset>
        <aside className="min-w-0 xl:sticky xl:top-7 xl:self-start">
          <div className="daily-summary rounded-3xl p-6">{hasLoanPrincipal(value) ? <p className="mb-4 text-xs leading-6 text-primary">대출 원금은 소비에서 제외해요. 이자는 대출 이외의 카테고리로 기록해 주세요.</p> : null}<h2 className="text-sm font-semibold">저장 전 확인</h2><dl className="mt-5 space-y-4"><div><dt className="text-xs text-muted-foreground">실제 결제</dt><dd className="mt-1 break-words text-2xl font-semibold tabular-nums">{amountMissing ? "금액 미확인" : formatMoney(value.paidAmount || "0", value.currency)}</dd></div><div><dt className="text-xs text-muted-foreground">내 소비</dt><dd className="mt-1 break-words text-xl font-semibold text-primary tabular-nums">{amountMissing || (serverDraft && value.shared && !value.ownAmount) ? "확인 필요" : formatMinor(consumptionMinor(value), value.currency)}</dd></div></dl>{!amountMissing && value.currency !== "KRW" ? <p className="mt-3 text-xs text-muted-foreground">{personalKrw === null ? "원화 미확정 · 원화 합계에서 분리" : `원화 소비 ${formatMinor(personalKrw, "KRW")}`}</p> : null}<p className="mt-4 text-xs leading-5 text-muted-foreground">{value.useKind === "period" ? "월간 정기지출에 반영" : usePreview?.bookDay ? `${usePreview.bookDay} 소비에 반영 · 한국 05시 기준` : "이용 날짜와 시각을 확인해 주세요."}</p></div>
          <div className="mt-4"><ReceiptSummary expense={value} /></div>
          <div ref={errorRef} tabIndex={-1} role={error ? "alert" : undefined} className={error ? "mt-4 rounded-xl bg-red-50 p-4 text-sm leading-6 text-destructive" : ""}>{error}</div>
          <div className="mt-4"><EditorDraftNotice pending={Boolean(editorDraft.pending) && !busy} storageFailed={editorDraft.storageFailed} /></div>
          {(stale || conflict) && <div role="alert" className="mt-4 rounded-xl bg-amber-50 p-4 text-sm leading-6 text-amber-900">
            <p>{stale ? "서버의 초안이 변경됐어요. " : ""}지금 작성한 내용은 이 화면에 남아 있어요.</p>
            <button type="button" onClick={reloadDraft} className="mt-2 underline">최신 초안 다시 불러오기</button>
          </div>}
          <Button type="submit" size="lg" disabled={busy || Boolean(stale)} className="mt-5 w-full"><Save size={16} />{busy ? "저장 중…" : editorDraft.pending ? "저장 결과 다시 확인" : serverDraft ? "지출로 확정" : existing ? "수정 저장" : "저장하고 상세 보기"}</Button>
          {serverDraft && !editorDraft.pending && <Button type="button" variant="secondary" className="mt-2 w-full" disabled={busy || Boolean(stale)} onClick={saveAsDraft}>초안 저장 후 목록으로</Button>}
          <Button type="button" variant="ghost" className="mt-2 w-full" onClick={cancel}>{editorDraft.pending ? "돌아가기" : "취소"}</Button>
          <p className="mt-3 text-center text-xs leading-5 text-muted-foreground">로그인한 계정의 장부에 저장돼요.</p>
        </aside>
      </fieldset>
    </form>
    <DemoNotice />
  </>;
}
