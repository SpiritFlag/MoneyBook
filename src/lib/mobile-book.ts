import { z } from "zod";
import { assetLedger, assetPosition, type Asset } from "./asset";
import { currencyInfo, currencySchema } from "./currency";
import { dailyRecords } from "./daily-records";
import { bookDate, parseDateQuery, todayInBook, todayInSeoul } from "./date";
import {
  categories, changeExpenseDate, changeExpenseTime, consumptionMinor, dailyExpensePresentation,
  dailyExpenses, daySummary, dominantCategory, expenseInputSchema, formatMinor, formatMoney,
  monthAmount, newExpense, ownMinor, receiptSummary, toMinor, type Category, type Expense,
} from "./expense";
import { RepositoryError, type Book } from "./expense-repository";
import { loansWithPayments } from "./loan-payment";
import {
  cancelled, cancellationAmount, consumptionRecords, incomeCategories, insuranceRecovered,
  netConsumption, newOperation, newRow, operationExpenses, operationInputSchema, operationLabels,
  operationPostings, statementDiscount, statementRows, type Operation,
} from "./operations";
import { searchBookRecords } from "./record-search";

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
export const mobileDraftSchema = z.object({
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
}).refine(value => value.revision !== undefined || z.uuid().safeParse(value.id).success, "새 거래 ID를 확인해 주세요.");
type MobileDraft = z.infer<typeof mobileDraftSchema>;
type PaymentChoice = { id: string; name: string; kind: string; currency: string; assetId: string | null };

function choices(book: Book): PaymentChoice[] {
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

function summarizeAsset(book: Book, asset: Asset, date: string, postings: ReturnType<typeof operationPostings>) {
  const { balance: minor } = assetPosition(asset, book.expenses, date, postings);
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
    subtitle: [[context, display.date, display.time].filter(Boolean).join(" "), expense.paymentMethod,
      categories[expense.category].label, cancelledInFull ? "전액 취소" : ""].filter(Boolean).join(" · "),
    amount, date: display.date, category: dominantCategory(expense),
  };
}

export function mobileDay(book: Book, date: string, now = new Date()) {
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
    date, today: todayInBook(now), assetDate, total: { text: formatMinor(total, "KRW"), pending }, rows, flows,
    assets: book.assets.filter(asset => !asset.hidden).map(asset => summarizeAsset(book, asset, assetDate, postings)),
    choices: choices(book),
    categories: Object.entries(categories).filter(([id]) => id !== "mixed").map(([id, category]) => ({ id, name: category.label })),
    incomeCategories: Object.entries(incomeCategories).map(([id, category]) => ({ id, name: category.label })),
  };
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
      ...expenseRow(book, original.get(item.id) ?? item, item.useDate),
      amount: amount === null ? "원화 미확정" : formatMinor(amount, "KRW"),
    }];
  });
  return { month, total: { text: formatMinor(confirmed, "KRW"), pending }, rows };
}

export function mobileAsset(book: Book, id: string, date: string) {
  const asset = book.assets.find(item => item.id === id);
  if (!asset) throw new RepositoryError("자산을 찾을 수 없어요.", 404);
  const postings = operationPostings(book.operations, book.assets);
  const rows = assetLedger(asset, book.expenses, postings)
    .filter(row => row.entry.paymentDate <= date).slice(-100).reverse().map(row => ({
      id: row.href.slice(row.href.lastIndexOf("/") + 1),
      title: row.entry.title,
      subtitle: [row.entry.paymentDate, row.entry.time, row.included ? "" : "기준일 이전"].filter(Boolean).join(" · "),
      amount: (row.amount > 0 ? "+" : "") + formatMinor(row.amount, asset.currency, book.gameCurrencies),
      date: row.entry.paymentDate,
      tone: row.amount > 0 ? "income" : row.amount < 0 ? "expense" : "neutral",
      kind: row.href.startsWith("/records/") ? "operation" : "expense",
      before: row.before === null ? null : formatMinor(row.before, asset.currency, book.gameCurrencies),
      after: row.after === null ? null : formatMinor(row.after, asset.currency, book.gameCurrencies),
    }));
  return { asset: summarizeAsset(book, asset, date, postings), rows, date };
}

export function mobileSearch(book: Book, query: string, start: string, end: string): { rows: MobileRow[] } {
  const rows = searchBookRecords(book, { query, start, end, collection: "all" }).slice(0, 100).map(row => {
    const kind = row.id.startsWith("expense:") ? "expense" : "operation";
    return {
      id: row.id.slice(row.id.indexOf(":") + 1), kind, tone: kind === "expense" ? "expense" : "neutral",
      title: row.title, subtitle: [row.date, row.label, row.context].filter(Boolean).join(" · "),
      amount: row.amount ? formatMoney(row.amount, row.currency, book.gameCurrencies) : "", date: row.date,
    } as const;
  });
  return { rows };
}

function expensePaymentId(expense: Expense, book: Book) {
  if (expense.debitCardId) return "card:" + expense.debitCardId;
  if (expense.assetId) return "asset:" + expense.assetId;
  if (expense.paymentKind === "card") {
    const card = book.cards.find(item => item.kind === "credit" && item.name === expense.paymentMethod);
    if (card) return "card:" + card.id;
  }
  if (expense.paymentKind === "cash" && expense.currency === "KRW" && expense.paymentMethod === "현금") return "cash";
  return "keep";
}

function simpleTransfer(op: Operation) {
  const row = op.rows[0];
  return op.kind === "transfer" && !op.parentId && op.rows.length === 1 && Boolean(row.fromId) &&
    !row.debitCardId && !row.cardId && !row.baseAmount && !row.baseReceived &&
    (!row.discount || row.discount === "0") && !row.discounts?.length && !row.rate &&
    row.date === op.date && row.time === op.time;
}

function expenseDraft(book: Book, expense: Expense) {
  if (expense.loanPayment) return null;
  return {
    id: expense.id, kind: "expense", revision: expense.revision, title: expense.title,
    amount: expense.paidAmount, category: expense.category, paymentId: expensePaymentId(expense, book),
    paymentName: expense.paymentMethod, currency: expense.currency, date: expense.paymentDate, time: expense.time, memo: expense.memo,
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
          { label: "결제수단", value: expense.paymentMethod },
          { label: "결제일", value: [expense.paymentDate, expense.time].filter(Boolean).join(" ") },
          { label: expense.useKind === "period" ? "이용기간" : "이용일", value: [expense.useDate, expense.useEnd || expense.useTime].filter(Boolean).join(expense.useEnd ? " – " : " ") },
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
  const billed = operation.kind === "statement" ? statementRows(operation, book, operation.id)
    .filter(row => operation.selected.includes(row.id)).map(row => ({
      label: row.title,
      value: row.amount === null ? "원화 미확정" : formatMinor(row.amount - statementDiscount(operation, row.id), "KRW"),
      recordId: row.href.slice(row.href.lastIndexOf("/") + 1),
      recordKind: row.href.startsWith("/records/") ? "operation" : "expense",
    })) : [];
  return {
    record: {
      ...operationRow(book, operation), revision: operation.revision,
      details: [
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

export function mobileSection(book: Book, section: string) {
  if (section === "loans") return { rows: loansWithPayments(book.loans, book.expenses).map(loanRow) };
  const bySection = {
    cards: ["statement", "cancel"],
    settlements: ["recovery", "insurance"],
    transport: ["transit", "toll", "toll-payment"],
    templates: ["template"],
  };
  if (!Object.hasOwn(bySection, section)) throw new RepositoryError("조회할 메뉴를 확인해 주세요.", 400);
  const operationKinds = bySection[section as keyof typeof bySection];
  const operations = book.operations.filter(op => operationKinds.includes(op.kind)).map(op => operationRow(book, op));
  const approvals = section === "cards" ? book.expenses.filter(expense => expense.paymentKind === "card" || expense.paymentKind === "debit").map(expense => ({
    ...expenseRow(book, expense, bookDate(expense.paymentDate, expense.time)),
    subtitle: [expense.paymentMethod, expense.paymentDate, expense.time].filter(Boolean).join(" · "),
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

function mobileExpenseInput(book: Book, draft: MobileDraft, prior?: Expense) {
  if (prior?.loanPayment) throw new RepositoryError("원리금 납입은 대출 상세에서 수정해 주세요.", 400);
  const existingPayment = prior && expensePaymentId(prior, book) === draft.paymentId;
  const payment = choices(book).find(item => item.id === draft.paymentId);
  if (!Object.hasOwn(categories, draft.category) || (draft.category === "mixed" && prior?.category !== "mixed"))
    throw new RepositoryError("분류를 확인해 주세요. 혼합 지출은 상품 명세와 함께 기록해 주세요.", 400);
  let base = prior ? changeExpenseDate(prior, "paymentDate", draft.date) : newExpense(draft.date);
  if (!existingPayment) {
    if (!payment) throw new RepositoryError("결제수단을 다시 선택해 주세요.", 400);
    const currency = payment.kind === "card" ? draft.currency ?? prior?.currency ?? "KRW" : payment.currency;
    if (prior && prior.currency !== currency) throw new RepositoryError("기존 결제의 통화 변경은 웹 거래 상세에서 진행해 주세요.", 400);
    const paymentKind = payment.kind as Expense["paymentKind"];
    base = {
      ...base, currency, receiptCurrency: prior?.receiptCurrency ?? currency, paymentKind,
      paymentMethod: payment.id === "cash" ? "현금" : payment.name, assetId: payment.assetId,
      debitCardId: paymentKind === "debit" ? payment.id.slice(5) : null,
    };
  } else if (draft.currency && draft.currency !== base.currency) {
    throw new RepositoryError("기존 결제의 통화 변경은 웹 거래 상세에서 진행해 주세요.", 400);
  }
  const valuationChanged = prior && prior.currency !== "KRW" && prior.paidAmount !== draft.amount && prior.krwAmount !== null;
  if (valuationChanged) throw new RepositoryError("환산이 확정된 결제는 웹 거래 상세에서 원화 금액과 함께 수정해 주세요.", 400);
  const value = { ...changeExpenseTime(base, "time", draft.time), title: draft.title, paidAmount: draft.amount, category: draft.category as Category, memo: draft.memo };
  const parsed = expenseInputSchema.safeParse(value);
  if (!parsed.success) throw new RepositoryError(parsed.error.issues[0].message, 400);
  return parsed.data;
}

function mobileOperationInput(book: Book, draft: MobileDraft, prior?: Operation) {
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

export async function saveMobileDraft(book: Book, repository: {
  save(input: z.infer<typeof expenseInputSchema>, id: string, revision: number | null): Promise<unknown>;
  saveOperation(input: z.infer<typeof operationInputSchema>, id: string, revision: number | null): Promise<unknown>;
}, draft: MobileDraft) {
  const revision = draft.revision ?? null;
  const date = bookDate(draft.date, draft.time);
  const kind = draft.kind === "expense" ? "expense" : "operation";
  const expense = revision !== null && kind === "expense" ? book.expenses.find(item => item.id === draft.id) : undefined;
  const operation = revision !== null && kind === "operation" ? book.operations.find(item => item.id === draft.id) : undefined;
  const current = expense ?? operation;
  const staleEdit = () => new RepositoryError("다른 화면에서 수정됐어요. 최신 기록을 다시 열어 주세요.", 409);
  if (revision !== null && !current) throw new RepositoryError("수정할 거래를 찾을 수 없어요.", 404);
  const replay = revision !== null && current?.revision === revision + 1;
  if (current && current.revision !== revision && !replay) throw staleEdit();
  try {
    if (kind === "expense") {
      const value = mobileExpenseInput(book, draft, expense);
      if (!replay) await repository.save(value, draft.id, revision);
      else if (JSON.stringify(value) !== JSON.stringify(expenseInputSchema.parse(expense))) throw staleEdit();
    } else {
      const value = mobileOperationInput(book, draft, operation);
      if (!replay) await repository.saveOperation(value, draft.id, revision);
      else if (JSON.stringify(value) !== JSON.stringify(operationInputSchema.parse(operation))) throw staleEdit();
    }
  } catch (error) {
    if (replay && error instanceof RepositoryError && error.status === 400) throw staleEdit();
    throw error;
  }
  return { id: draft.id, kind, date };
}
