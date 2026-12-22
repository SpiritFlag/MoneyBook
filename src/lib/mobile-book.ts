import { z } from "zod";
import { assetInputSchema, assetLedger, assetOrderSchema, assetPosition, assetVisibilitySchema, signedMinor, type Asset } from "./asset";
import { cardInputSchema } from "./card";
import { cardActivity, cardStatements, statementPaymentSummary } from "./card-activity";
import { currencies, currencyInfo, currencySchema, gameCurrencyInputSchema } from "./currency";
import { dailyOrderReferences, dailyRecords } from "./daily-records";
import { bookDate, parseDateQuery, todayInBook, todayInSeoul } from "./date";
import { formatLocalEvent, separateExpenseEvents, toLocalDraft, toSeoulExpense } from "./expense-time";
import {
  categories, changeExpenseDate, changeExpenseTime, consumptionMinor, dailyExpensePresentation,
  dailyExpenses, daySummary, dominantCategory, expenseInputSchema, followsPaymentDate, followsPaymentTime, formatMinor, formatMoney,
  monthAmount, newExpense, ownMinor, receiptSummary, toMinor, type Category, type Expense, type ExpenseInput,
} from "./expense";
import { createBookRepository, RepositoryError, type Book } from "./expense-repository";
import { loanPaymentInputSchema, loanScheduleBasis, loanScheduleKey, loansWithPayments, scheduleRepayment } from "./loan-payment";
import { mobileReview } from "./mobile-review";
import { loanPaymentMonthSchema, monthlyLoanPayments } from "./monthly-loan-payments";
import {
  cancelled, cancellationAmount, consumptionRecords, incomeCategories, insuranceRecovered,
  netConsumption, newOperation, newRow, operationExpenses, operationInputSchema, operationLabels,
  operationPostings, statementDiscount, statementRowMatchesExpense, statementRows, statementWithdrawalAmount, type Operation, type OperationKind,
} from "./operations";
import { searchBookRecords } from "./record-search";
import { isRecurringEnded, recurringDraft, recurringEndSchema, recurringRows, validMonth } from "./recurring";
import { retainedTrash } from "./trash";

type RecordKind = "expense" | "operation" | "loan";
type Tone = "income" | "expense" | "neutral";
type MobileRow = {
  id: string;
  kind: RecordKind;
  tone: Tone;
  title: string;
  subtitle: string;
  amount: string;
  date: string;
  category?: string;
};

const dateSchema = z.string().refine(value => parseDateQuery(value) !== null, "날짜를 확인해 주세요.");
const amountSchema = z.string().max(18).regex(/^\d+(?:\.\d+)?$/, "금액을 숫자로 입력해 주세요.");
const recordId = z.string().min(1).max(120);
export const mobileRecordKey = z.object({
  id: recordId,
  kind: z.enum(["expense", "operation"]),
  revision: z.number().int().positive(),
});
const expenseFields = expenseInputSchema.shape;
const itemSchema = expenseFields.items.element;
const mobileReceiptSchema = z.object({
  currency: expenseFields.receiptCurrency,
  total: expenseFields.receiptTotal.default(null),
  items: z.array(itemSchema.extend({
    category: z.preprocess(value => value === null ? undefined : value, itemSchema.shape.category),
  })).max(100),
  adjustments: expenseFields.adjustments,
});
const mobileExpenseDetailsSchema = z.object({
  paymentTimeZone: z.string().min(1).max(80).optional(),
  useTimeZone: z.string().min(1).max(80).optional(),
  useKind: expenseFields.useKind.optional(),
  useDate: expenseFields.useDate.optional(),
  useDateFollowsPayment: expenseFields.useDateFollowsPayment,
  useTime: expenseFields.useTime.unwrap().optional(),
  useTimeFollowsPayment: expenseFields.useTimeFollowsPayment,
  useEnd: expenseFields.useEnd.optional(),
  allocation: expenseFields.allocation.optional(),
  shared: expenseFields.shared.optional(),
  ownAmount: expenseFields.ownAmount.optional(),
  krwAmount: expenseFields.krwAmount.optional(),
  installmentMonths: expenseFields.installmentMonths.unwrap().nullable().optional(),
  monthlyRecurring: expenseFields.monthlyRecurring,
  recurringSeriesId: expenseFields.recurringSeriesId,
  recurringSourceId: expenseFields.recurringSourceId,
  valuationRate: expenseFields.valuationRate.unwrap().optional(),
  valuationSource: expenseFields.valuationSource.unwrap().optional(),
  topup: expenseFields.topup.unwrap().optional(),
  orderReference: expenseFields.orderReference.unwrap().optional(),
  orderSide: expenseFields.orderSide.unwrap().optional(),
});
export const simpleMobileDraftSchema = z.object({
  id: recordId,
  kind: z.enum(["expense", "income", "transfer"]).default("expense"),
  revision: z.number().int().positive().optional(),
  title: z.string().trim().min(1, "거래명을 입력해 주세요.").max(120),
  category: z.string().max(30).default("other"),
  amount: amountSchema,
  currency: currencySchema.optional(),
  paymentId: z.string().min(1, "결제수단이나 자산을 선택해 주세요.").max(130),
  date: dateSchema,
  time: z.preprocess(value => value === "" ? null : value,
    z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "시각을 확인해 주세요.").nullable().default(null)),
  memo: z.string().max(2000).default(""),
  toAssetId: recordId.optional(),
  received: z.preprocess(value => value === "" ? undefined : value, amountSchema.optional()),
  receipt: mobileReceiptSchema.optional(),
  expenseDetails: mobileExpenseDetailsSchema.optional(),
});
const fullMobileOperationDraftSchema = z.object({
  id: recordId,
  kind: z.literal("operation"),
  revision: z.number().int().positive().optional(),
  operation: operationInputSchema,
});
const mobileStatementPaymentDraftSchema = z.object({
  id: recordId,
  kind: z.literal("statement-payment"),
  revision: z.number().int().positive(),
  payment: operationInputSchema.shape.payment,
});
const mobileAssetDraftSchema = z.object({
  id: recordId, kind: z.literal("asset"),
  revision: z.number().int().positive().optional(), asset: assetInputSchema,
});
const mobileCardDraftSchema = z.object({
  id: z.uuid(), kind: z.literal("card"),
  revision: z.number().int().positive().optional(), card: cardInputSchema,
});
const mobileCurrencyDraftSchema = z.object({
  id: recordId.optional(), kind: z.literal("currency"),
  revision: z.number().int().positive().nullish(), currency: gameCurrencyInputSchema,
}).refine(value => value.id === undefined || value.id === value.currency.code, "재화 코드를 다시 확인해 주세요.");
const mobileLoanPaymentDraftSchema = z.object({
  id: recordId, kind: z.literal("loan-payment"),
  revision: z.number().int().positive().optional(), payment: loanPaymentInputSchema,
});
const mobileRestoreDraftSchema = z.object({
  id: recordId, kind: z.literal("restore"),
  expected: z.array(mobileRecordKey).min(1).max(200),
});
const mobileTemplateCopyDraftSchema = z.object({
  id: z.uuid(), kind: z.literal("template-copy"), sourceId: recordId,
  sourceRevision: z.number().int().positive(),
  title: z.string().trim().min(1, "템플릿 이름을 입력해 주세요.").max(120), date: dateSchema,
});
const mobileManagementDraftSchema = z.union([
  mobileTemplateCopyDraftSchema,
  mobileAssetDraftSchema, mobileCardDraftSchema, mobileCurrencyDraftSchema,
  mobileLoanPaymentDraftSchema, mobileRestoreDraftSchema,
  recurringEndSchema.extend({ kind: z.literal("recurring-end"), id: recordId.optional() }),
  assetVisibilitySchema.extend({ kind: z.literal("asset-visibility") }),
  assetOrderSchema.safeExtend({ kind: z.literal("asset-order"), id: recordId.optional() }),
]);
export const mobileDraftSchema = z.union([
  simpleMobileDraftSchema, fullMobileOperationDraftSchema, mobileStatementPaymentDraftSchema, mobileManagementDraftSchema,
]).refine(value => {
  if (value.kind === "asset" || value.kind === "loan-payment" || value.kind === "expense" ||
      value.kind === "income" || value.kind === "transfer" || value.kind === "operation") {
    return value.revision !== undefined || z.uuid().safeParse(value.id).success;
  }
  return true;
}, "새 거래 ID를 확인해 주세요.");
type MobileDraft = z.infer<typeof mobileDraftSchema>;
type SimpleMobileDraft = z.infer<typeof simpleMobileDraftSchema>;
type MobileManagementDraft = z.infer<typeof mobileManagementDraftSchema>;
type PaymentChoice = { id: string; name: string; kind: string; currency: string; assetId: string | null };

export function choices(book: Book): PaymentChoice[] {
  return [
    ...book.cards.flatMap(card => {
      const source = card.kind === "debit" ? book.assets.find(asset => asset.id === card.assetId && asset.kind === "account") : undefined;
      if (card.kind === "debit" && (!source || source.hidden)) return [];
      return [{ id: "card:" + card.id, name: card.name, kind: card.kind === "debit" ? "debit" : "card", currency: source?.currency ?? "KRW", assetId: source?.id ?? null }];
    }),
    ...book.assets.filter(asset => !asset.hidden).map(asset => ({
      id: "asset:" + asset.id, name: asset.name, kind: asset.kind, currency: asset.currency, assetId: asset.id,
    })),
    { id: "cash", name: "현금 (자산 연결 없음)", kind: "cash", currency: "KRW", assetId: null },
  ];
}

function availableCurrencies(book: Book) {
  const ids = new Set([...Object.keys(currencies), ...book.gameCurrencies.map(item => item.code)]);
  return [...ids].map(id => {
    const { label, unit, digits } = currencyInfo(id, book.gameCurrencies);
    const fixedRate = book.gameCurrencies.find(item => item.code === id)?.fixedRate ?? null;
    return { id, name: label, unit, digits, fixedRate };
  });
}

const operationKinds = Object.entries(operationLabels).filter(([id]) => id !== "statement")
  .map(([id, name]) => ({ id, name }));

export function mobileOperationDefaults(kind: string, date: string) {
  if (kind === "statement" || !Object.hasOwn(operationLabels, kind))
    throw new RepositoryError("앱에서 작성할 기록 종류를 확인해 주세요.", 400);
  return { operation: newOperation(kind as OperationKind, date), row: newRow(date, "") };
}

export function mobileEditorOptions(book: Book) {
  return {
    assets: book.assets, cards: book.cards, currencies: availableCurrencies(book),
    gameCurrencies: book.gameCurrencies, operationKinds,
    expenses: book.expenses.map(expense => ({
      ...expenseRow(book, expense), revision: expense.revision,
      paymentKind: expense.paymentKind, paymentMethod: expense.paymentMethod,
      currency: expense.currency, paidAmount: expense.paidAmount, shared: expense.shared,
      items: expense.items,
    })),
    operations: book.operations.filter(operation => operation.kind !== "statement" && operation.kind !== "template")
      .map(operation => ({
        ...operationRow(book, operation), operationKind: operation.kind,
        revision: operation.revision, amount: operation.amount, currency: operation.currency, assetId: operation.assetId,
      })),
  };
}

function summarizeAsset(book: Book, asset: Asset, minor: number | null) {
  const { unit, digits } = currencyInfo(asset.currency, book.gameCurrencies);
  return {
    id: asset.id, name: asset.name, unit, minor, precision: digits, kind: asset.kind, currency: asset.currency,
    balance: minor === null ? "잔액 미확인" : formatMinor(minor, asset.currency, book.gameCurrencies),
  };
}

function operationRow(book: Book, operation: Operation): MobileRow {
  const tone = operation.kind === "income" || operation.kind === "recovery" || operation.kind === "insurance" ? "income" : "neutral";
  const statementStatus = operation.kind !== "statement" ? "" : operation.payment ? "납부 완료" : operation.verified ? "검산 완료" : "검산 중";
  return {
    id: operation.id, kind: "operation", tone, title: operation.title,
    subtitle: [operationLabels[operation.kind], operation.date, operation.time, statementStatus].filter(Boolean).join(" · "),
    amount: operation.kind === "template" || !operation.amount ? "" : formatMoney(operation.amount, operation.currency, book.gameCurrencies),
    date: operation.date,
  };
}

function expenseRow(book: Book, expense: Expense, date = expense.paymentDate): MobileRow {
  const display = dailyExpensePresentation(expense, date);
  const event = display.kind === "payment-only" || display.kind === "recurring" ? "payment" : "use";
  const local = formatLocalEvent(expense, event);
  const showBoth = display.kind === "normal" && (expense.paymentLocal || expense.useLocal) && separateExpenseEvents(expense);
  const stamp = showBoth
    ? "이용 " + (local ?? ["한국", display.date, display.time].filter(Boolean).join(" ")) +
      " · 결제 " + (formatLocalEvent(expense, "payment") ?? ["한국", expense.paymentDate, expense.time].filter(Boolean).join(" "))
    : local ?? [display.date, display.time].filter(Boolean).join(" ");
  const context = { normal: "", recurring: "기간형 결제", "usage-only": "이용", "payment-only": "결제" }[display.kind];
  const cancelledInFull = cancelled(expense.id, book.operations);
  const adjusted = cancellationAmount(expense, book.operations) > 0 || insuranceRecovered(expense.id, book.operations) > 0;
  const net = netConsumption(expense, book.operations);
  const amount = cancelledInFull ? formatMinor(0, expense.currency, book.gameCurrencies)
    : adjusted ? net === null ? "원화 미확정" : formatMinor(net, "KRW")
    : formatMinor(consumptionMinor(expense), expense.currency, book.gameCurrencies);
  const derived = expense.id.startsWith("operation:");
  return {
    id: derived ? expense.id.slice(10) : expense.id,
    kind: derived ? "operation" : "expense", tone: "expense", title: expense.title,
    subtitle: [[context, stamp].filter(Boolean).join(" "), expense.paymentMethod,
      categories[expense.category].label, cancelledInFull ? "전액 취소" : ""].filter(Boolean).join(" · "),
    amount, date: display.date, category: dominantCategory(expense),
  };
}

export function mobileDay(book: Book, date: string, now = new Date(), offline = false) {
  const derived = operationExpenses(book.operations);
  const daily = dailyExpenses([...book.expenses, ...derived], date);
  const rows = dailyRecords(daily, book.operations, date).flatMap(entry => {
    if (entry.expense) return [expenseRow(book, entry.expense, date)];
    if (!entry.income) return [];
    const op = entry.income;
    return [{
      ...operationRow(book, op),
      subtitle: [incomeCategories[op.incomeCategory].label, op.date, op.time].filter(Boolean).join(" · "),
      amount: "+" + formatMoney(op.amount, op.currency, book.gameCurrencies),
    }];
  });
  const flows = book.operations.filter(op => {
    if (["income", "template", "transit", "toll"].includes(op.kind)) return false;
    if (op.kind === "transfer") return op.rows.some(row => bookDate(row.date, row.time) === date);
    if (op.kind === "statement") return op.payment && bookDate(op.payment.date, op.payment.time) === date;
    return bookDate(op.date, op.time) === date;
  }).map(op => operationRow(book, op));
  const { total, pending } = daySummary(consumptionRecords(book.expenses, book.operations), date);
  const assetDate = todayInSeoul(now);
  const postings = operationPostings(book.operations, book.assets);
  return {
    date, today: todayInBook(now), assetDate, expenseTimeZones: true,
    total: { text: formatMinor(total, "KRW"), pending }, rows, flows,
    assets: book.assets.filter(asset => !asset.hidden).map(asset => summarizeAsset(book, asset, assetPosition(asset, book.expenses, assetDate, postings).balance)),
    choices: choices(book),
    categories: Object.entries(categories).map(([id, category]) => ({ id, name: category.label })),
    currencies: availableCurrencies(book),
    operationKinds,
    ...(offline ? {
      rawAssets: book.assets,
      rawCards: book.cards,
      gameCurrencies: book.gameCurrencies,
      operationPresets: Object.fromEntries(operationKinds.map(({ id }) => [id, newOperation(id as OperationKind, date)])),
      expenseChoices: book.expenses.map(expense => ({
        id: expense.id, name: expense.title, currency: expense.currency, amount: expense.paidAmount,
        date: expense.paymentDate, paymentKind: expense.paymentKind, paymentMethod: expense.paymentMethod,
        revision: expense.revision, shared: expense.shared, category: expense.category, kind: "expense",
        items: expense.items.map(item => ({ id: item.id, name: item.name })),
      })),
      operationTollChoices: book.operations.filter(operation => operation.kind === "toll").flatMap(operation =>
        operation.rows.map(row => ({
          id: operation.id + "/" + row.id,
          title: [operation.title, row.name].filter(Boolean).join(" · "),
          date: row.date,
        }))),
      orderReferences: dailyOrderReferences(book, newExpense(date)),
      valuationChoices: book.operations.filter(operation => operation.kind === "transfer").flatMap(operation =>
        operation.rows.filter(row => row.toId && row.rate).map(row => ({
          id: operation.id + "/" + row.id,
          title: operation.title + " · " + (row.name || "충전") + " · " + row.rate + "원",
          rate: row.rate, assetId: row.toId,
        }))),
      offlineRecords: mobileOfflineRecords(book, [...rows, ...flows]),
    } : {}),
    incomeCategories: Object.entries(incomeCategories).map(([id, category]) => ({ id, name: category.label })),
  };
}

function mobileOfflineRecords(book: Book, rows: readonly MobileRow[]) {
  const expenseIds = new Set(book.expenses.map(expense => expense.id));
  const operationIds = new Set(book.operations.map(operation => operation.id));
  const seen = new Set<string>();
  return rows.filter(row => {
    const key = row.kind + ":" + row.id;
    if (seen.has(key) || !(row.kind === "expense" ? expenseIds.has(row.id) :
      row.kind === "operation" && operationIds.has(row.id))) return false;
    seen.add(key);
    return true;
  }).slice(0, 60).map(({ id, kind }) => ({ id, kind, record: mobileRecord(book, id, kind).record }));
}

export function mobileMonth(book: Book, month: string) {
  let confirmed = 0;
  let pending = 0;
  const original = new Map(book.expenses.map(expense => [expense.id, expense]));
  const rows = consumptionRecords(book.expenses, book.operations).flatMap(item => {
    const amount = monthAmount(item, month);
    if (amount === undefined) return [];
    if (amount === null) pending++;
    else confirmed += amount;
    return [{
      ...expenseRow(book, original.get(item.id) ?? item, bookDate(item.useDate, item.useTime)),
      amount: amount === null ? "원화 미확정" : formatMinor(amount, "KRW"),
    }];
  });
  return { month, total: { text: formatMinor(confirmed, "KRW"), pending }, rows };
}

const mobileAssetFilterSchema = z.enum(["all", "transfer", "statement"]);
export function mobileAsset(book: Book, id: string, date: string, month: string | null = null, kind = "all") {
  const filter = mobileAssetFilterSchema.safeParse(kind);
  if (!filter.success || (month !== null && month !== "all" && !validMonth(month)))
    throw new RepositoryError("자산 원장 조회 월과 거래 종류를 확인해 주세요.", 400);
  const asset = book.assets.find(item => item.id === id);
  if (!asset) throw new RepositoryError("자산을 찾을 수 없어요.", 404);
  const postings = operationPostings(book.operations, book.assets);
  const ledger = assetLedger(asset, book.expenses, postings);
  const matchingRecords = filter.data === "all" ? null : new Set(book.operations
    .filter(operation => operation.kind === filter.data).map(operation => "/records/" + operation.id));
  const matching = ledger.filter(row => {
    if (month === null && row.entry.paymentDate > date) return false;
    if (month !== null && month !== "all" && !row.entry.paymentDate.startsWith(month + "-")) return false;
    return matchingRecords === null || matchingRecords.has(row.href);
  });
  const rows = (month === null ? matching.slice(-100) : matching).reverse().map(row => {
    const future = row.entry.paymentDate > date;
    return {
      id: row.href.slice(row.href.lastIndexOf("/") + 1),
      title: row.entry.title,
      subtitle: [row.entry.paymentDate, row.entry.time, !row.included ? "기준일 이전" : future ? "미래 기록" : ""]
        .filter(Boolean).join(" · "),
      amount: (row.amount > 0 ? "+" : "") + formatMinor(row.amount, asset.currency, book.gameCurrencies),
      date: row.entry.paymentDate,
      tone: row.amount > 0 ? "income" : row.amount < 0 ? "expense" : "neutral",
      kind: row.href.startsWith("/records/") ? "operation" : "expense",
      before: row.before === null ? null : formatMinor(row.before, asset.currency, book.gameCurrencies),
      after: row.after === null ? null : formatMinor(row.after, asset.currency, book.gameCurrencies),
      included: row.included, future,
    };
  });
  const position = assetPosition(asset, book.expenses, date, postings);
  const opening = asset.openingBalance === null ? null : signedMinor(asset.openingBalance, asset.currency);
  return {
    asset: summarizeAsset(book, asset, position.balance), rows, date, input: asset, month, filter: filter.data,
    position: {
      net: position.net, netText: formatMinor(position.net, asset.currency, book.gameCurrencies),
      won: position.won, wonText: position.won === null ? null : formatMinor(position.won, "KRW"), effective: position.effective,
    },
    opening: {
      date: asset.openingDate, minor: opening,
      text: opening === null ? null : formatMinor(opening, asset.currency, book.gameCurrencies),
    },
  };
}

export function mobileCard(book: Book, id: string, start = "", end = "") {
  if (start && end && start > end)
    throw new RepositoryError("조회 시작일과 종료일을 확인해 주세요.", 400);
  const card = book.cards.find(item => item.id === id);
  if (!card) throw new RepositoryError("카드를 찾을 수 없어요.", 404);
  const approvals = cardActivity(card, book, start, end).map(row => {
    const cancellation = row.statement?.preWithdrawalCancelled?.includes(row.id) ? "출금 전 매출취소"
      : row.cancelled ? "전액 취소" : row.cancelledAmount ? "부분 취소 " + formatMinor(row.cancelledAmount, "KRW") : "";
    const status = row.statement ? row.statement.payment ? "납부 완료" : "명세서 검산 완료"
      : row.draft ? "임시저장 대조 중" : card.kind === "credit" && !row.cancelled ? "명세서 대조 전" : "";
    const installments = row.installments ? "무이자 " + row.installments.months + "개월 · " +
      row.installments.billed + "회 청구 확인 · " + row.installments.paid + "회 납부" : "";
    return {
      id: row.href.slice(row.href.lastIndexOf("/") + 1),
      rowId: row.id,
      kind: row.href.startsWith("/transactions/") ? "expense" as const : "operation" as const,
      tone: "expense" as const, title: row.title, date: row.date,
      subtitle: [row.date, row.time, row.topup ? "카드 충전" : "", cancellation, installments, status]
        .filter(Boolean).join(" · "),
      amount: formatMoney(row.amount, row.currency, book.gameCurrencies),
      currency: row.currency, krwAmount: row.krwAmount, statementId: row.statement?.id,
    };
  });
  const statements = card.kind === "debit" ? [] : cardStatements(card, book).map(operation => ({
    ...operationRow(book, operation), subtitle: [operation.month, statementPaymentSummary(operation, book).status]
      .filter(Boolean).join(" · "),
  }));
  return {
    title: card.name + (card.kind === "debit" ? " 결제내역" : " 승인내역"), card,
    rows: [...approvals, ...statements], statements,
  };
}

export function mobileSearch(book: Book, query: string, start: string, end: string, collection = "all"): { rows: MobileRow[] } {
  const rows = searchBookRecords(book, { query, start, end, collection }).slice(0, 100).map(row => {
    const kind = row.id.startsWith("expense:") ? "expense" : "operation";
    return {
      id: row.id.slice(row.id.indexOf(":") + 1), kind, tone: kind === "expense" ? "expense" : "neutral",
      title: row.title, subtitle: [row.localPayment ?? row.date, row.label, row.context].filter(Boolean).join(" · "),
      amount: row.amount ? formatMoney(row.amount, row.currency, book.gameCurrencies) : "", date: row.date,
    } as const;
  });
  return { rows };
}

export function expensePaymentId(expense: ExpenseInput, book: Book) {
  if (expense.debitCardId) return "card:" + expense.debitCardId;
  if (expense.assetId) return "asset:" + expense.assetId;
  if (expense.paymentKind === "card") {
    const card = book.cards.find(item => item.kind === "credit" && item.name === expense.paymentMethod);
    if (card) return "card:" + card.id;
  }
  if (expense.paymentKind === "cash" && expense.paymentMethod === "현금") return "cash";
  return "keep";
}

function simpleTransfer(op: Operation) {
  const row = op.rows[0];
  return op.kind === "transfer" && !op.parentId && op.rows.length === 1 && Boolean(row.fromId) &&
    !row.debitCardId && !row.cardId && !row.baseAmount && !row.baseReceived &&
    (!row.discount || row.discount === "0") && !row.discounts?.length && !row.rate &&
    row.date === op.date && row.time === op.time;
}

function expenseDraft(book: Book, expense: ExpenseInput & { id: string; revision?: number; loanPayment?: Expense["loanPayment"] }, local = toLocalDraft(expense)) {
  if (expense.loanPayment) return null;
  return {
    id: expense.id, kind: "expense", revision: expense.revision, title: expense.title,
    amount: expense.paidAmount, category: expense.category, paymentId: expensePaymentId(expense, book),
    paymentName: expense.paymentMethod, currency: expense.currency, date: local.paymentDate, time: local.time, memo: expense.memo,
    receipt: {
      currency: expense.receiptCurrency, total: expense.receiptTotal,
      items: expense.items, adjustments: expense.adjustments,
    },
    expenseDetails: {
      paymentTimeZone: local.paymentTimeZone, useTimeZone: expense.useKind === "once" ? local.useTimeZone : undefined,
      useKind: expense.useKind, useDate: local.useDate, useDateFollowsPayment: followsPaymentDate(expense),
      useTime: local.useTime, useTimeFollowsPayment: expense.useKind === "once" && followsPaymentTime(expense), useEnd: expense.useEnd,
      allocation: expense.allocation, monthlyRecurring: expense.monthlyRecurring ?? false,
      recurringSeriesId: expense.recurringSeriesId, recurringSourceId: expense.recurringSourceId,
      shared: expense.shared, ownAmount: expense.ownAmount, krwAmount: expense.krwAmount,
      installmentMonths: expense.installmentMonths ?? null,
      installmentLocked: Boolean(expense.installmentMonths) && book.operations.some(operation =>
        operation.kind === "statement" && operation.verified &&
        operation.selected.some(rowId => statementRowMatchesExpense(rowId, expense.id))),
      valuationRate: expense.valuationRate, valuationSource: expense.valuationSource,
      topup: expense.topup, orderReference: expense.orderReference, orderSide: expense.orderSide,
    },
  };
}

function operationDraft(operation: Operation) {
  if (operation.time?.length === 8 || !(operation.kind === "income" || simpleTransfer(operation))) return null;
  const row = operation.kind === "transfer" ? operation.rows[0] : undefined;
  return {
    id: operation.id, kind: operation.kind, revision: operation.revision, title: operation.title,
    amount: row?.amount ?? operation.amount, category: operation.incomeCategory, currency: operation.currency,
    paymentId: "asset:" + (row?.fromId ?? operation.assetId),
    received: row?.received, toAssetId: row?.toId, date: operation.date, time: operation.time, memo: operation.memo,
  };
}

export function mobileRecord(book: Book, id: string, kind: RecordKind) {
  if (kind === "loan") {
    const loan = loansWithPayments(book.loans, book.expenses).find(item => item.id === id);
    if (!loan) throw new RepositoryError("대출을 찾을 수 없어요.", 404);
    return {
      record: {
        ...loanRow(loan),
        loan,
        loanSchedule: loan.schedule.map(row => ({
          key: loanScheduleKey(row), basis: loanScheduleBasis(row), row,
          payment: scheduleRepayment(loan, row) ?? null,
          recordedExpense: book.expenses.find(expense => expense.loanPayment?.loanId === loan.id &&
            expense.loanPayment.scheduleKey === loanScheduleKey(row)) ?? null,
        })),
        details: [
          { label: "확인한 원금 잔액", value: formatMinor(loan.remainingPrincipal, "KRW") },
          { label: "확인일", value: loan.informationDate },
          { label: "상환 방식", value: loan.repaymentMethod },
          { label: "대출 실행일", value: loan.startDate },
          { label: "만기일", value: loan.maturityDate ?? "미확인" },
          { label: "다음 납입 예정", value: loan.nextPayment ? loan.nextPayment.date + " · " + formatMinor(loan.nextPayment.total, "KRW") : "미확인" },
        ],
        draft: null,
      },
    };
  }
  if (kind === "expense") {
    const expense = book.expenses.find(item => item.id === id);
    if (!expense) throw new RepositoryError("거래를 찾을 수 없어요.", 404);
    const amount = formatMoney(expense.paidAmount, expense.currency, book.gameCurrencies);
    const receipt = receiptSummary(expense);
    return {
      record: {
        ...expenseRow(book, expense), revision: expense.revision, amount,
        details: [
          ...(expense.createdVia ? [{ label: "작성 출처", value: "MCP" }] : []),
          { label: "결제수단", value: expense.paymentMethod },
          { label: "결제일", value: formatLocalEvent(expense, "payment") ?? [expense.paymentDate, expense.time].filter(Boolean).join(" ") },
          { label: expense.useKind === "period" ? "이용기간" : "이용일", value: formatLocalEvent(expense, "use") ?? [expense.useDate, expense.useEnd || expense.useTime].filter(Boolean).join(expense.useEnd ? " – " : " ") },
          { label: "분류", value: categories[expense.category].label },
          { label: "본인 부담", value: expense.shared ? formatMinor(ownMinor(expense), expense.currency, book.gameCurrencies) : "" },
          ...expense.items.flatMap(item => [
            { label: item.name + (item.quantity > 1 ? " × " + item.quantity : ""),
              value: formatMinor((toMinor(item.unitPrice, expense.receiptCurrency) ?? 0) * item.quantity, expense.receiptCurrency, book.gameCurrencies) },
            ...item.discounts.map(discount => ({ label: item.name + " · " + discount.name,
              value: "−" + formatMoney(discount.amount, expense.receiptCurrency, book.gameCurrencies) })),
          ]),
          ...expense.adjustments.map(adjustment => ({
            label: adjustment.name, value: (adjustment.kind === "discount" ? "−" : "+") +
              formatMoney(adjustment.amount, expense.receiptCurrency, book.gameCurrencies),
          })),
          { label: "세부내역 미상", value: receipt.status === "unknown" ? formatMinor(receipt.difference ?? 0, expense.receiptCurrency, book.gameCurrencies) : "" },
          { label: "메모", value: expense.memo },
        ].filter(detail => detail.value),
        draft: expenseDraft(book, expense),
      },
    };
  }
  const operation = book.operations.find(item => item.id === id);
  if (!operation) throw new RepositoryError("기록을 찾을 수 없어요.", 404);
  const asset = book.assets.find(asset => asset.id === operation.assetId);
  const statementItems = operation.kind === "statement" ? statementRows(operation, book, operation.id) : [];
  const billed = statementItems.filter(row => operation.selected.includes(row.id)).map(row => ({
      label: row.title,
      value: row.amount === null ? "원화 미확정" : formatMinor(row.amount - statementDiscount(operation, row.id), "KRW"),
      recordId: row.href.slice(row.href.lastIndexOf("/") + 1),
      recordKind: row.href.startsWith("/records/") ? "operation" : "expense",
    }));
  return {
    record: {
      ...operationRow(book, operation), revision: operation.revision,
      details: [
        ...(operation.createdVia ? [{ label: "작성 출처", value: "MCP" }] : []),
        { label: "구분", value: operationLabels[operation.kind] },
        { label: "날짜", value: [operation.date, operation.time].filter(Boolean).join(" ") },
        { label: "자산", value: asset?.name ?? "" },
        { label: "카드", value: operation.card },
        { label: "청구월", value: operation.kind === "statement" ? operation.month : "" },
        { label: "상태", value: operation.kind === "statement" ? operation.payment ? "납부 완료" : operation.verified ? "검산 완료 · 납부 기록 없음" : "검산 중" : "" },
        { label: "납부일", value: operation.payment?.date ?? "" },
        { label: "메모", value: operation.memo },
        ...billed,
      ].filter(detail => detail.value),
      draft: operationDraft(operation),
      operation: operation.kind === "statement" ? null : operation,
      statement: operation.kind === "statement" ? {
        verified: operation.verified, payment: operation.payment,
        expectedAmount: statementWithdrawalAmount(operation, statementItems),
      } : null,
    },
  };
}

function loanRow(loan: Book["loans"][number]): MobileRow {
  return {
    id: loan.id, title: loan.name, kind: "loan", tone: "neutral", subtitle: loan.institution,
    amount: formatMinor(loan.recordedRemainingPrincipal ?? loan.remainingPrincipal, "KRW"),
    date: loan.informationDate,
  };
}

export function mobileLoanPayments(book: Book, month: string) {
  const parsed = loanPaymentMonthSchema.safeParse(month);
  if (!parsed.success) throw new RepositoryError("조회 월을 확인해 주세요.", 400);
  const monthly = monthlyLoanPayments(book.loans, book.expenses, parsed.data);
  return {
    ...monthly,
    rows: monthly.rows.map(row => ({
      ...row, key: loanScheduleKey(row.schedule), basis: loanScheduleBasis(row.schedule),
    })),
  };
}

export function mobileSection(book: Book, section: string, month = todayInBook().slice(0, 7)) {
  if (section === "review") return {
    ...mobileReview(book),
    drafts: (book.expenseDrafts ?? []).map(({ id, revision, expense, issues }) => {
      const draft = expenseDraft(book, { ...expense, id }, expense)!;
      return { ...draft, draftRevision: revision, issues, paymentId: draft.paymentId === "keep" ? "" : draft.paymentId };
    }),
  };
  if (section === "loans") return { rows: loansWithPayments(book.loans, book.expenses).map(loanRow) };
  if (section === "recurring") {
    const ends = book.recurringEnds ?? [];
    const series = recurringRows(book.expenses, month, ends).map(row => {
      const ended = isRecurringEnded(ends, row.id, month);
      const draft = row.previous && !row.current.length && !ended
        ? expenseDraft(book, { ...recurringDraft(row.previous, month), id: crypto.randomUUID() }) : null;
      return { ...row, ended, draft, latestRevision: row.latest.revision };
    });
    const rows = series.map(row => ({
      ...expenseRow(book, row.latest), seriesId: row.id, name: row.latest.title, month,
      effectiveMonth: row.paymentDate?.slice(0, 7) ?? month,
      ended: row.ended, draft: row.draft,
    }));
    return { rows, month, series, ends };
  }
  if (section === "trash") {
    const entries = retainedTrash(book.trash ?? []).filter(entry => !entry.operations.some(operation => operation.kind === "statement"));
    return { rows: [], entries };
  }
  const bySection = {
    cards: ["statement", "cancel"],
    settlements: ["recovery", "insurance"],
    transport: ["transit", "toll", "toll-payment"],
    templates: ["template"],
    income: ["income"],
    transfers: ["transfer"],
  };
  if (!Object.hasOwn(bySection, section)) throw new RepositoryError("조회할 메뉴를 확인해 주세요.", 400);
  const operationKinds = bySection[section as keyof typeof bySection];
  const operations = book.operations.filter(op => operationKinds.includes(op.kind)).map(op => operationRow(book, op));
  const approvals = section === "cards" ? book.expenses.filter(expense => expense.paymentKind === "card" || expense.paymentKind === "debit").map(expense => ({
    ...expenseRow(book, expense, bookDate(expense.paymentDate, expense.time)),
    subtitle: [expense.paymentMethod, formatLocalEvent(expense, "payment") ?? [expense.paymentDate, expense.time].filter(Boolean).join(" · ")].join(" · "),
    amount: formatMoney(expense.paidAmount, expense.currency, book.gameCurrencies), date: expense.paymentDate,
  })) : [];
  return {
    rows: [...operations, ...approvals].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 100),
  };
}

function selectedAsset(book: Book, id: string | undefined, retained?: string) {
  const asset = book.assets.find(item => item.id === id && (!item.hidden || item.id === retained));
  if (!asset) throw new RepositoryError("계좌나 자산을 다시 선택해 주세요.", 400);
  return asset;
}

function validateMoney(amount: string, currency: string) {
  if (toMinor(amount, currency) === null)
    throw new RepositoryError(currencyInfo(currency).unit + " 금액의 소수 자릿수 또는 범위를 확인해 주세요.", 400);
}

export function mobileExpenseInput(book: Book, draft: SimpleMobileDraft, prior?: Expense) {
  if (prior?.loanPayment) throw new RepositoryError("원리금 납입은 대출 상세에서 수정해 주세요.", 400);
  const recurringSourceId = prior ? undefined : draft.expenseDetails?.recurringSourceId;
  const previousPayment = prior ?? (recurringSourceId
    ? book.expenses.find(expense => expense.id === recurringSourceId) : undefined);
  const existingPayment = previousPayment && expensePaymentId(previousPayment, book) === draft.paymentId;
  const payment = choices(book).find(item => item.id === draft.paymentId);
  if (!Object.hasOwn(categories, draft.category) || (draft.category === "mixed" && !draft.receipt && prior?.category !== "mixed"))
    throw new RepositoryError("분류를 확인해 주세요. 혼합 지출은 상품 명세와 함께 기록해 주세요.", 400);
  if ((prior?.paymentLocal && !draft.expenseDetails?.paymentTimeZone) || (prior?.useLocal &&
      draft.expenseDetails?.useKind !== "period" && !draft.expenseDetails?.useTimeZone && !draft.expenseDetails?.useTimeFollowsPayment))
    throw new RepositoryError("해외 시각이 있는 거래예요. 시간대를 지원하는 앱에서 다시 열어 주세요.", 409);
  let base = prior ? changeExpenseDate(toLocalDraft(prior), "paymentDate", draft.date) : newExpense(draft.date);
  if (!prior && previousPayment && existingPayment) {
    const { currency, receiptCurrency, paymentKind, paymentMethod, assetId, debitCardId } = previousPayment;
    base = { ...base, currency, receiptCurrency, paymentKind, paymentMethod, assetId, debitCardId };
  }
  if (!existingPayment) {
    if (!payment) throw new RepositoryError("결제수단을 다시 선택해 주세요.", 400);
    const independentCurrency = payment.kind === "card" || (payment.kind === "cash" && payment.assetId === null);
    const currency = independentCurrency ? draft.currency ?? prior?.currency ?? "KRW" : payment.currency;
    if (prior && prior.currency !== currency && draft.expenseDetails === undefined)
      throw new RepositoryError("기존 결제의 통화와 원화 금액을 함께 수정해 주세요.", 400);
    const paymentKind = payment.kind as Expense["paymentKind"];
    base = {
      ...base, currency, receiptCurrency: prior?.receiptCurrency ?? currency, paymentKind,
      paymentMethod: payment.id === "cash" ? "현금" : payment.name, assetId: payment.assetId,
      debitCardId: paymentKind === "debit" ? payment.id.slice(5) : null,
    };
  } else if (draft.currency && draft.currency !== base.currency) {
    const independentCurrency = base.paymentKind === "card" || (base.paymentKind === "cash" && base.assetId === null);
    if (!independentCurrency || draft.expenseDetails === undefined)
      throw new RepositoryError("기존 결제의 통화와 원화 금액을 함께 수정해 주세요.", 400);
    base = { ...base, currency: draft.currency };
  }
  const valuationChanged = prior && prior.currency !== "KRW" && prior.krwAmount !== null &&
    (prior.paidAmount !== draft.amount || prior.currency !== base.currency);
  if (valuationChanged && draft.expenseDetails?.krwAmount === undefined)
    throw new RepositoryError("환산이 확정된 결제는 원화 금액과 함께 수정해 주세요.", 400);
  const { installmentMonths, recurringSeriesId, ...details } = draft.expenseDetails ?? {};
  const value = {
    ...changeExpenseTime(base, "time", draft.time), ...details,
    title: draft.title, paidAmount: draft.amount, category: draft.category as Category, memo: draft.memo,
    recurringSeriesId: prior ? prior.recurringSeriesId : recurringSeriesId,
    recurringSourceId: prior?.recurringSourceId ?? recurringSourceId,
    ...(installmentMonths === undefined ? {} : { installmentMonths: installmentMonths ?? undefined }),
    ...(draft.receipt ? {
      receiptCurrency: draft.receipt.currency, receiptTotal: draft.receipt.total,
      items: draft.receipt.items, adjustments: draft.receipt.adjustments,
    } : {}),
  };
  if (value.useKind === "period") { value.useTime = null; value.useTimeFollowsPayment = false; }
  let normalized: ExpenseInput;
  try { normalized = toSeoulExpense(value); }
  catch (error) { throw new RepositoryError(error instanceof Error ? error.message : "시간대를 확인해 주세요.", 400); }
  const parsed = expenseInputSchema.safeParse(normalized);
  if (!parsed.success) throw new RepositoryError(parsed.error.issues[0].message, 400);
  return parsed.data;
}

function mobileOperationInput(book: Book, draft: SimpleMobileDraft, prior?: Operation) {
  if (prior && (prior.kind !== draft.kind || !operationDraft(prior))) throw new RepositoryError("연결된 거래의 수정은 웹 상세에서 진행해 주세요.", 400);
  if (!draft.paymentId.startsWith("asset:")) throw new RepositoryError("계좌나 자산을 선택해 주세요.", 400);
  const from = selectedAsset(book, draft.paymentId.slice(6), prior?.rows[0]?.fromId || prior?.assetId);
  validateMoney(draft.amount, from.currency);
  const common = {
    title: draft.title, date: draft.date, time: draft.time, memo: draft.memo,
    currency: from.currency, amount: draft.amount,
  };
  function validate(input: unknown) {
    const result = operationInputSchema.safeParse(input);
    if (!result.success) throw new RepositoryError(result.error.issues[0].message, 400);
    return result.data;
  }
  if (draft.kind === "income") {
    if (!Object.hasOwn(incomeCategories, draft.category)) throw new RepositoryError("수입 분류를 확인해 주세요.", 400);
    return validate({
      ...(prior ?? newOperation("income", draft.date)), ...common,
      assetId: from.id, incomeCategory: draft.category,
    });
  }
  const existingRow = prior?.rows[0];
  const to = selectedAsset(book, draft.toAssetId, existingRow?.toId);
  const received = draft.received ?? (from.currency === to.currency ? draft.amount : "");
  validateMoney(received, to.currency);
  return validate({
    ...(prior ?? newOperation("transfer", draft.date)), ...common,
    rows: [{
      ...(existingRow ?? newRow(draft.date, draft.id)), fromId: from.id, toId: to.id,
      amount: draft.amount, received, date: draft.date, time: draft.time,
    }],
  });
}

type MobileRepository = Pick<ReturnType<typeof createBookRepository>,
  "save" | "saveOperation" | "saveAsset" | "saveCard" | "saveGameCurrency" | "saveLoanPayment" |
  "restoreTrash" | "endRecurring" | "setAssetVisibility" | "reorderAssets">;

function existingRetryRepository(book: Book) {
  // A lost response can be replayed only against the captured record. Delegate exact
  // canonical comparison to the ordinary storage rules without allowing a new write.
  return createBookRepository({
    async read() { return structuredClone(book); },
    transact(action) {
      return action(structuredClone(book), async () => {
        throw new Error("An existing mobile retry must not write.");
      });
    },
  });
}

async function saveMobileStatementPayment(
  book: Book, repository: MobileRepository, draft: z.infer<typeof mobileStatementPaymentDraftSchema>,
) {
  const statement = book.operations.find(operation => operation.id === draft.id && operation.kind === "statement");
  if (!statement) throw new RepositoryError("카드 명세서를 찾을 수 없어요.", 404);
  if (!statement.verified) throw new RepositoryError("웹에서 명세서 검산을 먼저 완료해 주세요.", 409);
  if (statement.revision !== draft.revision + 1 ||
    JSON.stringify(statement.payment) !== JSON.stringify(draft.payment)) {
    await repository.saveOperation({ ...statement, payment: draft.payment }, draft.id, draft.revision);
  }
  return {
    id: draft.id, kind: "operation" as const,
    date: draft.payment ? bookDate(draft.payment.date, draft.payment.time) : bookDate(statement.date, statement.time),
  };
}

function sortedRestoreKeys(records: readonly { kind: string; id: string; revision: number }[]) {
  return records.map(row => JSON.stringify([row.kind, row.id, row.revision])).sort();
}

function assertRestored(book: Book, draft: Extract<MobileManagementDraft, { kind: "restore" }>) {
  if (!draft.expected.every(row => {
    const records = row.kind === "expense" ? book.expenses : book.operations.filter(operation => operation.kind !== "statement");
    return records.some(record => record.id === row.id && record.revision === row.revision + 1);
  })) throw new RepositoryError("아직 복원 결과를 확인할 수 없어요. 최신 휴지통을 다시 열어 주세요.", 409);
}

async function saveMobileManagement(book: Book, repository: MobileRepository, draft: MobileManagementDraft) {
  const date = todayInBook();
  if (draft.kind === "restore") {
    const entry = retainedTrash(book.trash ?? []).find(row => row.id === draft.id);
    if (!entry) assertRestored(book, draft);
    else {
      if (entry.operations.some(operation => operation.kind === "statement"))
        throw new RepositoryError("카드 명세서는 웹에서 관리해 주세요.", 403);
      const expected = sortedRestoreKeys([
        ...entry.expenses.map(expense => ({ ...expense, kind: "expense" })),
        ...entry.operations.map(operation => ({ ...operation, kind: "operation" })),
      ]);
      if (JSON.stringify(expected) !== JSON.stringify(sortedRestoreKeys(draft.expected)))
        throw new RepositoryError("휴지통 기록이 바뀌었어요. 최신 내용을 다시 확인해 주세요.", 409);
      await repository.restoreTrash(draft.id);
    }
    return { id: draft.id, kind: draft.kind, date };
  }
  if (draft.kind === "template-copy") {
    const existing = book.operations.find(operation => operation.id === draft.id);
    if (existing) {
      if (existing.kind !== "template" || existing.sourceId !== draft.sourceId ||
        existing.sourceRevision !== draft.sourceRevision || existing.title !== draft.title || existing.date !== draft.date) {
        throw new RepositoryError("같은 ID에 다른 템플릿이 있어요. 최신 목록을 확인해 주세요.", 409);
      }
    } else {
      const source = book.expenses.find(expense => expense.id === draft.sourceId);
      if (!source) throw new RepositoryError("복제할 지출을 찾을 수 없어요.", 404);
      if (source.revision !== draft.sourceRevision)
        throw new RepositoryError("원지출이 바뀌었어요. 최신 지출에서 템플릿을 다시 만들 수 있어요.", 409);
      await repository.saveOperation({
        ...newOperation("template", draft.date), title: draft.title, sourceId: source.id,
        sourceRevision: source.revision, template: expenseInputSchema.parse(source),
      }, draft.id, null);
    }
    return { id: draft.id, kind: "operation" as const, date: draft.date };
  }
  if (draft.kind === "recurring-end") {
    await repository.endRecurring(draft);
    return { id: draft.id ?? draft.seriesId, kind: draft.kind, date };
  }
  if (draft.kind === "asset-order") {
    await repository.reorderAssets(draft);
    return { id: draft.id ?? "assets", kind: draft.kind, date };
  }
  if (draft.kind === "asset-visibility") {
    const existing = book.assets.find(asset => asset.id === draft.id);
    if (existing?.revision !== draft.revision + 1 || (existing.hidden ?? false) !== draft.hidden)
      await repository.setAssetVisibility(draft);
    return { id: draft.id, kind: draft.kind, date };
  }

  const revision = draft.revision ?? null;
  const prior = draft.kind === "asset" ? book.assets.find(asset => asset.id === draft.id)
    : draft.kind === "card" ? book.cards.find(card => card.id === draft.id)
      : draft.kind === "currency" ? book.gameCurrencies.find(currency => currency.code === draft.currency.code)
        : book.expenses.find(expense => expense.id === draft.id);
  const replay = revision !== null && prior?.revision === revision + 1;
  const storage = replay ? existingRetryRepository(book) : repository;
  const effectiveRevision = replay ? null : revision;
  if (draft.kind === "asset") await storage.saveAsset(draft.asset, draft.id, effectiveRevision);
  if (draft.kind === "card") await storage.saveCard(draft.card, draft.id, effectiveRevision);
  if (draft.kind === "currency") {
    await storage.saveGameCurrency(draft.currency, effectiveRevision);
    return { id: draft.currency.code, kind: draft.kind, date };
  }
  if (draft.kind === "loan-payment") {
    await storage.saveLoanPayment(draft.payment, draft.id, effectiveRevision);
    return { id: draft.id, kind: "expense" as const, date: bookDate(draft.payment.date, draft.payment.time) };
  }
  return { id: draft.id, kind: draft.kind, date };
}

export async function saveMobileDraft(book: Book, repository: MobileRepository, draft: MobileDraft) {
  if (draft.kind === "statement-payment") return saveMobileStatementPayment(book, repository, draft);
  if (!("paymentId" in draft) && draft.kind !== "operation")
    return saveMobileManagement(book, repository, draft);
  const revision = draft.revision ?? null;
  const timing = draft.kind === "operation" ? draft.operation : draft;
  let date = bookDate(timing.date, timing.time);
  const kind = draft.kind === "expense" ? "expense" : "operation";
  const expense = revision !== null && kind === "expense" ? book.expenses.find(item => item.id === draft.id) : undefined;
  const operation = revision !== null && kind === "operation" ? book.operations.find(item => item.id === draft.id) : undefined;
  const current = expense ?? operation;
  const staleEdit = () => new RepositoryError("다른 화면에서 수정됐어요. 최신 기록을 다시 열어 주세요.", 409);
  if (revision !== null && !current) throw new RepositoryError("수정할 거래를 찾을 수 없어요.", 404);
  const replay = revision !== null && current?.revision === revision + 1;
  if (current && current.revision !== revision && !replay) throw staleEdit();
  if (operation?.kind === "statement" || (draft.kind === "operation" && draft.operation.kind === "statement"))
    throw new RepositoryError("카드 명세서 작성·검산은 웹에서 할 수 있어요.", 403);

  const writer = replay ? existingRetryRepository(book) : repository;
  try {
    if (draft.kind === "expense") {
      const value = mobileExpenseInput(book, draft, expense);
      date = bookDate(value.paymentDate, value.time);
      await writer.save(value, draft.id, replay ? null : revision);
    } else {
      const value = draft.kind === "operation" ? draft.operation : mobileOperationInput(book, draft, operation);
      if (!replay && revision === null && value.kind === "cancel" && value.cancelRoute === "exclude" &&
        value.cancelScope === "full" && !book.expenses.some(expense => expense.id === value.sourceId)) {
        throw new RepositoryError("원래 지출에 대한 전액 취소 결과를 최신 기록에서 확인해 주세요.", 409);
      }
      await writer.saveOperation(value, draft.id, replay ? null : revision);
    }
  } catch (error) {
    if (replay && error instanceof RepositoryError && [400, 409].includes(error.status)) throw staleEdit();
    throw error;
  }
  return { id: draft.id, kind, date };
}

type MobileRecordKey = z.infer<typeof mobileRecordKey>;

function matchingTrashedRecord(book: Book, key: MobileRecordKey) {
  const retained = retainedTrash(book.trash ?? []);
  return retained.some(entry => {
    const records = key.kind === "expense" ? entry.expenses : entry.operations.filter(row => row.kind !== "statement");
    return records.some(record => record.id === key.id && record.revision === key.revision);
  });
}

export async function trashMobileRecord(
  book: Book,
  repository: Pick<ReturnType<typeof createBookRepository>, "moveToTrash">,
  key: MobileRecordKey,
  reread: () => Promise<Book>,
) {
  const { id, kind, revision } = key;
  if (kind === "operation" && book.operations.some(operation => operation.id === id && operation.kind === "statement"))
    throw new RepositoryError("카드 명세서는 웹에서 관리해 주세요.", 403);
  if (!matchingTrashedRecord(book, key)) {
    try {
      await repository.moveToTrash(kind, id, revision);
    } catch (error) {
      if (!(error instanceof RepositoryError && error.status === 404) || !matchingTrashedRecord(await reread(), key))
        throw error;
    }
  }
  return { id, kind };
}
