import { randomUUID } from "node:crypto";
import { z } from "zod";
import { bookReview } from "./book-review";
import { bookDate } from "./date";
import { currencySchema, currencyOptions } from "./currency";
import { consumptionKrw, expenseInputSchema, newExpense, receiptSummary, type ExpenseInput } from "./expense";
import { toSeoulExpense, type ExpenseTimeDraft } from "./expense-time";
import { RepositoryError, type Book, type createBookRepository } from "./expense-repository";
import { draftProblems, duplicateExpenses, postExpense, putDraft, requireDraft } from "./draft-service";
import { choices, expensePaymentId } from "./expense-payments";
import { cancelled } from "./operations";
import { recurringDraft } from "./recurring";
import { page } from "./mcp-queries";
import { revisionFields } from "./mcp-exploration";

const field = expenseInputSchema.shape;
const id = z.string().min(1).max(120);
const revision = z.number().int().positive();
const amount = field.paidAmount;
const date = field.paymentDate;
const time = field.time;
const discount = z.strictObject({ name: z.string().min(1).max(100), amount });
const items = z.array(z.strictObject({
  name: z.string().min(1).max(120), unitPrice: amount.optional(), quantity: z.number().int().min(1).max(100000).default(1),
  category: field.items.element.shape.category, discounts: z.array(discount).max(20).optional(),
})).max(100);
const adjustments = z.array(discount.extend({ kind: z.enum(["discount", "surcharge"]) })).max(30);
const topup = z.strictObject({
  fromId: id.optional(), cardId: id.optional(), debitCardId: id.optional(), amount: amount.optional(),
  received: amount.optional(), sameTime: z.boolean(), date: date.optional(), time: time.optional(), rate: z.string().max(20).optional(),
}).nullable();
const purchaseFields = {
  title: z.string().trim().min(1).max(120).optional(), category: field.category.optional(),
  amount: amount.optional(), currency: currencySchema.optional(),
  paymentId: id.optional().describe("Exact payment choice ID from prepare_expense (cash, asset:ID, card:ID)."),
  paymentDate: date.optional(), time: time.optional(), paymentTimeZone: z.string().max(80).optional(),
  useDate: date.optional(), useTime: time.optional(), useTimeZone: z.string().max(80).optional(),
  items: items.optional(), adjustments: adjustments.optional(), memo: field.memo.optional(),
  ownAmount: field.ownAmount.optional(), krwAmount: field.krwAmount.optional(),
  receiptCurrency: currencySchema.optional(), receiptTotal: field.receiptTotal.optional(),
  installmentMonths: field.installmentMonths.nullable(), topup: topup.optional(),
};
const purchase = z.strictObject({
  ...purchaseFields, basedOn: id.optional().describe("Reuse title, category, currency and payment choice only. Supply actual amount and date."),
  reuseItems: z.boolean().optional().describe("Only when the same products and quantities were explicitly confirmed. Never copies discounts."),
});
const draftKey = { draftId: z.uuid(), draftRevision: revision };
const draftEdit = purchase.extend({ draftId: z.uuid().optional(), draftRevision: revision.optional() });
const allowDuplicate = z.boolean().optional().describe("Set true only after the user confirms a distinct purchase.");
const record = purchase.extend({ allowDuplicate });
const confirm = z.strictObject({ ...draftKey, allowDuplicate });
const recurring = z.strictObject({
  ...purchaseFields, sourceId: id, paymentDate: date, amount, useEnd: date.optional(),
  paymentConfirmed: z.literal(true), allowDuplicate,
});
const updateDetails = z.strictObject({
  expenseId: id, revision, memo: field.memo.optional(),
  appendItems: items.optional(), appendAdjustments: adjustments.optional(),
  renameItems: z.array(z.strictObject({ itemId: id, name: z.string().trim().min(1).max(120) })).max(100).optional(),
});
const pages = { offset: z.number().int().min(0).default(0), limit: z.number().int().min(1).max(100).default(25) };
export const prepareSchema = draftEdit.extend(revisionFields);
export const listDraftSchema = z.strictObject({ ...revisionFields, ...pages, draftId: z.uuid().optional() });
export const pendingSchema = z.strictObject({ ...revisionFields, ...pages, group: z.enum(["currency","shared","receipt","toll","drafts"]).optional() });
type Purchase = z.infer<typeof draftEdit>;
type Repository = ReturnType<typeof createBookRepository>;

function itemRows(input: z.infer<typeof items>) {
  return input.map(item => ({ ...item, id: randomUUID(), unitPrice: item.unitPrice ?? "",
    discounts: (item.discounts ?? []).map(d => ({ ...d, id: randomUUID() })) }));
}
function adjustmentRows(input: z.infer<typeof adjustments>) {
  return input.map(a => ({ ...a, id: randomUUID() }));
}

function compose(book: Book, q: Purchase, initial?: ExpenseTimeDraft) {
  if (!!q.draftId !== !!q.draftRevision || (q.draftId && q.basedOn) || (q.reuseItems && (!q.basedOn || q.items)))
    throw new RepositoryError("초안 ID와 버전을 함께 지정하고 이전 거래 복사와 구분해 주세요.", 400);
  const prior = q.basedOn ? book.expenses.find(e => e.id === q.basedOn) : undefined;
  if (q.basedOn && (!prior || prior.loanPayment || prior.useKind !== "once" || cancelled(prior.id, book.operations)))
    throw new RepositoryError("복사 가능한 일회성 지출을 찾을 수 없어요.", 404);
  const previous = q.draftId ? requireDraft(book, q.draftId, q.draftRevision!) : undefined;
  const base: ExpenseTimeDraft = previous?.expense ?? initial ?? { ...newExpense(""), category: "other" };
  const method = q.paymentId ?? expensePaymentId(prior ?? base, book);
  const payment = choices(book).find(p => p.id === method);
  if (q.paymentId && !payment) throw new RepositoryError("prepare_expense에서 결제수단 ID를 다시 확인해 주세요.", 400);
  const currency = q.currency ?? prior?.currency ?? (payment?.assetId && !previous && !initial ? payment.currency : base.currency);
  if (q.reuseItems && prior && (prior.receiptCurrency !== (q.receiptCurrency ?? currency) || prior.currency !== currency))
    throw new RepositoryError("이전 거래와 통화가 달라 상품 명세를 다시 입력해 주세요.", 400);
  if (previous && currency !== base.currency && ((base.paidAmount && !q.amount) || (base.shared && q.ownAmount === undefined) ||
      (base.topup && q.topup === undefined) || (base.items.length && !q.items) || (base.adjustments.length && !q.adjustments) ||
      (base.receiptTotal && q.receiptTotal === undefined)))
    throw new RepositoryError("통화를 바꿀 때는 기존 결제액, 명세, 본인 부담과 충전을 함께 확인해 주세요.", 400);
  if (q.receiptCurrency && base.receiptCurrency !== q.receiptCurrency && ((base.items.length && !q.items) || (base.adjustments.length && !q.adjustments)))
    throw new RepositoryError("명세 통화를 바꾸려면 금액도 함께 입력해 주세요.", 400);
  const paymentDate = q.paymentDate ?? base.paymentDate;
  const sameDate = base.useKind === "once" && !q.useDate && base.useDateFollowsPayment !== false;
  const sameTime = base.useKind === "once" && q.useTime === undefined && !q.useTimeZone && !q.useDate && base.useTimeFollowsPayment !== false;
  const paidTime = q.time === undefined ? base.time : q.time;
  const paidAmount = q.amount ?? base.paidAmount;
  const changed = currency !== base.currency || paidAmount !== base.paidAmount;
  const draft: ExpenseTimeDraft = {
    ...base, title: q.title ?? prior?.title ?? base.title, category: q.category ?? prior?.category ?? base.category,
    paidAmount, currency, paymentDate, time: paidTime,
    paymentTimeZone: q.paymentTimeZone ?? base.paymentTimeZone ?? "Asia/Seoul",
    useDate: sameDate ? paymentDate : q.useDate ?? base.useDate, useDateFollowsPayment: sameDate,
    useTime: sameTime ? paidTime : q.useTime !== undefined ? q.useTime : q.useDate ? null : base.useTime,
    useTimeFollowsPayment: sameTime, useTimeZone: q.useTimeZone ?? (sameTime ? q.paymentTimeZone : undefined) ?? base.useTimeZone ?? "Asia/Seoul",
    memo: q.memo ?? base.memo, installmentMonths: q.installmentMonths === null ? undefined : q.installmentMonths ?? base.installmentMonths,
    ownAmount: q.ownAmount === undefined ? base.ownAmount : q.ownAmount,
    shared: q.ownAmount === undefined ? base.shared : q.ownAmount !== null,
    krwAmount: q.krwAmount !== undefined ? q.krwAmount : changed ? null : base.krwAmount,
    receiptTotal: q.receiptTotal === undefined ? base.receiptTotal : q.receiptTotal,
    receiptCurrency: q.receiptCurrency ?? (base.currency === base.receiptCurrency ? currency : base.receiptCurrency),
    items: q.items ? itemRows(q.items) : q.reuseItems && prior ? prior.items.map(item => ({ ...item, id: randomUUID(), discounts: [] })) : base.items,
    adjustments: q.adjustments ? adjustmentRows(q.adjustments) : base.adjustments,
  };
  if (payment && (q.paymentId || (!previous && !initial))) {
    draft.assetId = payment.assetId;
    draft.paymentKind = payment.kind as ExpenseInput["paymentKind"];
    draft.debitCardId = payment.kind === "debit" ? payment.id.slice(5) : null;
    draft.paymentMethod = payment.id === "cash" ? "현금" : payment.name;
  }
  if (q.topup === null) draft.topup = null;
  else if (q.topup) {
    const t = q.topup;
    if (t.sameTime && (t.date || t.time)) throw new RepositoryError("동시 충전은 결제 일시를 사용해요. 별도 충전 일시는 따로 지정해 주세요.", 400);
    const debit = t.debitCardId ? book.cards.find(c => c.id === t.debitCardId && c.kind === "debit") : undefined;
    const fromId = t.fromId ?? debit?.assetId ?? "";
    const source = book.assets.find(a => a.id === fromId);
    draft.topup = { ...t, fromId, amount: t.amount ?? "",
      received: t.received ?? (source?.currency === currency ? t.amount ?? "" : ""), rate: t.rate ?? "",
      date: t.sameTime ? paymentDate : t.date ?? "", time: t.sameTime ? paidTime : t.time ?? null };
  }
  if (draft.topup?.sameTime) draft.topup = { ...draft.topup, date: paymentDate, time: paidTime };
  if (draft.category === "loan" || draft.items.some(i => i.category === "loan"))
    throw new RepositoryError("원리금은 대출 납입 화면에서 기록해 주세요.", 400);
  return draft;
}

function assess(book: Book, draft: ExpenseTimeDraft) {
  const issues = draftProblems(book, draft);
  return { issues, input: issues.length ? null : expenseInputSchema.parse(toSeoulExpense(draft)) };
}
export async function prepareExpense(book: Book, q: z.infer<typeof prepareSchema>) {
  const draft = compose(book, q);
  const { issues, input } = assess(book, draft);
  const similar = draft.title ? book.expenses.filter(e => !e.loanPayment &&
    e.title.toLowerCase().includes(draft.title.toLowerCase())).sort((a,b) => b.paymentDate.localeCompare(a.paymentDate))
    .slice(0, 6).map(e => ({ id: e.id, title: e.title, amount: e.paidAmount, currency: e.currency, category: e.category,
      paymentDate: e.paymentDate, paymentId: expensePaymentId(e, book), cancelled: cancelled(e.id, book.operations) })) : [];
  const duplicates = input ? duplicateExpenses(book, input) : [];
  let preview = null;
  if (input) {
    try {
      const saved = await postExpense(structuredClone(book), q.draftId ?? randomUUID(), input, true);
      preview = { paymentDate: saved.paymentDate, paymentTime: saved.time, paymentMethod: saved.paymentMethod,
        amount: saved.paidAmount, currency: saved.currency, paymentKind: saved.paymentKind,
        consumptionKrw: consumptionKrw(saved), bookDate: saved.useKind === "once" ? bookDate(saved.useDate, saved.useTime) : null,
        useDate: saved.useDate, useEnd: saved.useEnd, topup: saved.topup, receipt: receiptSummary(saved) };
    } catch (error) {
      if (!(error instanceof RepositoryError)) throw error;
      issues.push(error.message);
    }
  }
  return { choices: choices(book), currencies: currencyOptions(book.gameCurrencies), similar, duplicates, issues, preview,
    canRecord: !issues.length && !duplicates.length, draft, requestId: randomUUID() };
}
export function listDrafts(book: Book, q: z.infer<typeof listDraftSchema>) {
  return page((book.expenseDrafts ?? []).filter(d => !q.draftId || d.id === q.draftId)
    .map(d => ({ ...d, paymentId: expensePaymentId(d.expense, book) })), q);
}
export function pendingReviews(book: Book, q: z.infer<typeof pendingSchema>) {
  const groups = bookReview(book.expenses, book.operations);
  const tasks = groups.flatMap(group => group.items.map(item => ({ ...item, group: group.id,
    revision: book.expenses.find(e => e.id === item.id)?.revision, unit: typeof item.amount === "number" ? "minor" : "decimal" })));
  const drafts = (book.expenseDrafts ?? []).map(d => ({ group: "drafts", id: d.id, title: d.expense.title,
    issues: d.issues, revision: d.revision, date: d.expense.paymentDate }));
  return { counts: { ...Object.fromEntries(groups.map(g => [g.id, g.items.length])), drafts: drafts.length },
    ...page([...drafts, ...tasks].filter(t => !q.group || q.group === t.group), q) };
}
function draftResult(book: Book, id: string, rev: number | undefined, draft: ExpenseTimeDraft, issues?: string[]) {
  if (!draft.title && !draft.paidAmount && !draft.memo && !draft.items.length)
    throw new RepositoryError("거래명, 금액, 상품, 메모 중 하나 이상 입력해 주세요.", 400);
  const saved = putDraft(book, id, rev, draft, issues);
  return { status: "draft", id: saved.id, revision: saved.revision, issues: saved.issues, posted: false };
}
async function recordOrDraft(book: Book, id: string, draft: ExpenseTimeDraft, allow: boolean | undefined, final = false) {
  const { input, issues } = assess(book, draft);
  if (!input) {
    if (final) throw new RepositoryError(issues.join(", "), 400);
    return draftResult(book, id, undefined, draft, issues);
  }
  const e = await postExpense(book, id, input, allow);
  return { status: "recorded", id, revision: e.revision, posted: true, title: e.title,
    amount: e.paidAmount, currency: e.currency, paymentDate: e.paymentDate, paymentMethod: e.paymentMethod,
    consumptionKrw: consumptionKrw(e), useDate: e.useDate, useEnd: e.useEnd, topup: e.topup };
}

export const expenseTools = {
  record_expense: {
    description: "Record one actual purchase, optionally with its actual linked top-up. Use local paymentDate/time with IANA zone, original decimal amounts. Incomplete or unreconciled input creates only a draft: check posted/status. Never assume missing facts.",
    schema: record,
    execute(book: Book, _repository: Repository, q: z.infer<typeof record>, id: string) {
      return recordOrDraft(book, id, compose(book, q), q.allowDuplicate);
    },
  },
  save_expense_draft: {
    description: "Create a non-posting expense draft, or patch it with draftId + draftRevision. Omitted fields stay unchanged. Supplying items, adjustments or topup replaces that entire section. Omit unknown prices.",
    schema: draftEdit,
    execute(book: Book, _repository: Repository, q: Purchase, id: string) {
      return draftResult(book, q.draftId ?? id, q.draftRevision, compose(book, q));
    },
  },
  finalize_expense_draft: {
    description: "Post the reviewed draft at its current draftRevision exactly once. Never finalize an incomplete or unconfirmed draft.",
    schema: confirm,
    execute(book: Book, _repository: Repository, q: z.infer<typeof confirm>) {
      const draft = requireDraft(book, q.draftId, q.draftRevision);
      if (draft.expense.category === "loan" || draft.expense.items.some(i => i.category === "loan"))
        throw new RepositoryError("대출 납입은 전용 화면에서 기록해 주세요.", 400);
      return recordOrDraft(book, draft.id, draft.expense, q.allowDuplicate, true);
    },
  },
  record_recurring_expense: {
    description: "Record a confirmed actual payment from last month's recurring period expense. sourceId is the previous expense ID. Confirm payment date, amount and reuse of payment method/period. No prediction. Does not copy receipts, sharing, top-ups or foreign KRW amount.",
    schema: recurring,
    execute(book: Book, _repository: Repository, q: z.infer<typeof recurring>, id: string) {
      const source = book.expenses.find(e => e.id === q.sourceId);
      if (!source || source.loanPayment || cancelled(source.id, book.operations)) throw new RepositoryError("유효한 전월 거래를 확인해 주세요.", 404);
      let template: ExpenseInput;
      try { template = recurringDraft(source, q.paymentDate.slice(0, 7)); }
      catch { throw new RepositoryError("직전 달의 반복 결제 기록을 지정해 주세요.", 400); }
      const draft = compose(book, q, { ...template, items: [], adjustments: [], topup: null, receiptTotal: null,
        receiptCurrency: template.currency, shared: false, ownAmount: null, memo: "", krwAmount: null, installmentMonths: undefined });
      if (q.useEnd) draft.useEnd = q.useEnd;
      return recordOrDraft(book, id, draft, q.allowDuplicate);
    },
  },
  update_expense_details: {
    description: "Only edit memo, rename existing items by ID, or append receipt lines to one expense. Get its latest revision first. Cannot remove lines, change payments or edit loan repayments.",
    schema: updateDetails,
    async execute(book: Book, repository: Repository, q: z.infer<typeof updateDetails>) {
      const e = book.expenses.find(row => row.id === q.expenseId);
      if (!e || e.loanPayment || cancelled(e.id, book.operations)) throw new RepositoryError("보완할 수 있는 지출을 찾을 수 없어요.", 404);
      if (e.revision !== q.revision) throw new RepositoryError("원지출이 변경됐어요. 최신 거래를 다시 확인해 주세요.", 409);
      const names = new Map(q.renameItems?.map(i => [i.itemId, i.name]));
      if (names.size !== (q.renameItems?.length ?? 0) || [...names.keys()].some(key => !e.items.some(i => i.id === key)))
        throw new RepositoryError("바꿀 상품 ID를 확인해 주세요.", 400);
      if (!names.size && q.memo === undefined && !q.appendItems?.length && !q.appendAdjustments?.length)
        throw new RepositoryError("보완할 내용을 알려 주세요.", 400);
      if (q.appendItems?.some(i => i.category === "loan" || !i.unitPrice))
        throw new RepositoryError("추가할 상품의 분류와 단가를 확인해 주세요.", 400);
      const input = expenseInputSchema.parse({ ...e, memo: q.memo ?? e.memo,
        items: [...e.items.map(i => ({ ...i, name: names.get(i.id) ?? i.name })), ...itemRows(q.appendItems ?? [])],
        adjustments: [...e.adjustments, ...adjustmentRows(q.appendAdjustments ?? [])] });
      if ((q.appendItems?.length || q.appendAdjustments?.length) && receiptSummary(input).status === "over")
        throw new RepositoryError("상품 명세가 결제액을 초과해요.", 400);
      const updated = await repository.saveReceipt(e.id, q.revision, input);
      return { id: updated.id, revision: updated.revision, receipt: receiptSummary(updated) };
    },
  },
};
