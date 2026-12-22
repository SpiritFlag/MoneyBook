import { currencySchema, currencyInfo, type GameCurrency } from "./currency";
import type { Card } from "./card";
import { z } from "zod";
import {
  expenseInputSchema,
  newExpense,
  ownKrw,
  ownMinor,
  consumptionKrw,
  toMinor,
  receiptSummary,
  type Expense,
  type Currency,
} from "./expense";
import { signedMinor, rateUnits, type Asset } from "./asset";
import { parseDateQuery } from "./date";
import { transitLegSchema, transitFundingSchema, transitEvents, transitFare, transitTotals, transitRoute, validateTransitLegs, validTransitTime } from "./transit";

export const incomeCategories = {
  employment: { label: "근로소득", image: "/characters/income_employment.png" },
  financial: { label: "금융소득", image: "/characters/income_financial.png" },
  benefit: { label: "혜택·지원금", image: "/characters/income_benefit.png" },
  other: { label: "기타 수입", image: "/characters/income_other.png" },
  loan: { label: "대출", image: "/characters/income_loan.png" },
} as const;
export const operationLabels = {
  income: "수입·입금",
  transfer: "자산 이동·충전",
  recovery: "분담금 회수",
  insurance: "보험금 회수",
  transit: "대중교통",
  toll: "하이패스 이용",
  "toll-payment": "하이패스 출금",
  cancel: "카드 매출취소",
  statement: "카드 명세서",
  template: "자주 쓰는 거래",
} as const;
export type OperationKind = keyof typeof operationLabels;
const date = z
  .string()
  .refine((v) => parseDateQuery(v) !== null, "날짜를 확인해 주세요.");
const time = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/)
  .nullable();
const text = z.string().max(120);
const amount = z.string().max(20);
const rowSchema = z.object({
  id: text,
  name: text,
  date,
  time,
  fromId: text,
  cardId: text.optional(),
  debitCardId: text.optional(),
  toId: text,
  amount,
  received: amount,
  baseAmount: amount,
  discount: amount,
  discounts: z.array(z.object({ id: text, name: text, amount })).max(30).optional(),
  baseReceived: amount,
  bonus: amount,
  rate: amount,
  action: z.enum(["board", "alight", "transfer"]),
  route: text,
});
export type OperationRow = z.infer<typeof rowSchema>;
// Older records only stored a total. An explicit empty list means all discounts were removed.
export function transferDiscounts(row: OperationRow) {
  return row.discounts ?? (row.discount !== "" && row.discount !== "0"
    ? [{ id: `${row.id}-discount`, name: "포인트·쿠폰 할인", amount: row.discount }]
    : []);
}
export function transferDiscountTotal(row: OperationRow, currency: Currency) {
  return transferDiscounts(row).reduce((sum, discount) => sum + (toMinor(discount.amount, currency) ?? 0), 0);
}
export const operationInputSchema = z.object({
  kind: z.enum([
    "income",
    "transfer",
    "recovery",
    "insurance",
    "transit",
    "toll",
    "toll-payment",
    "cancel",
    "statement",
    "template",
  ]),
  incomeCategory: z.enum(["employment", "financial", "benefit", "other", "loan"]).default("other"),
  recoverySurplusAsIncome: z.boolean().optional(),
  title: z.string().trim().min(1, "기록 이름을 입력해 주세요.").max(120),
  date,
  time,
  currency: currencySchema,
  amount,
  assetId: text,
  sourceId: text,
  parentId: text.default(""),
  memo: z.string().max(2000),
  rows: z.array(rowSchema).max(100),
  journey: z.array(transitLegSchema).max(20).optional(),
  transitFunding: transitFundingSchema.nullable().optional(),
  transitPaymentDate: date.optional(),
  allocations: z
    .array(
      z.object({ targetId: text, itemId: text, amount, deductible: amount, excludedItemIds: z.array(text.min(1)).max(100).optional() }),
    )
    .max(100),
  card: text,
  month: z.string().max(7),
  start: date,
  end: date,
  selected: z.array(text).max(500),
  deferred: z.array(text).max(500),
  billingDiscounts: z.array(z.object({ rowId: text.min(1), amount })).max(500).optional(),
  installmentAmounts: z.array(z.object({ rowId: text.min(1), amount })).max(500).optional(),
  preWithdrawalCancelled: z.array(text.min(1)).max(500).optional(),
  fee: amount,
  feeChecked: z.boolean(),
  verified: z.boolean(),
  payment: z.object({ assetId: text, date, time, amount }).nullable(),
  cancelRoute: z.enum(["exclude", "credit", "refund"]),
  cancelScope: z.enum(["full", "partial"]).optional(),
  sourceRevision: z.number().int().positive().optional(),
  template: expenseInputSchema.nullable(),
});
export type OperationInput = z.infer<typeof operationInputSchema>;
// Explicit conversion of existing item allocations; never change saved records on read.
export function combineInsuranceAllocations(allocations: OperationInput["allocations"], expenses: readonly Expense[]) {
  const combined = new Set<string>();
  return allocations.flatMap(allocation => {
    if (combined.has(allocation.targetId)) return [];
    const group = allocations.filter(a => a.targetId === allocation.targetId);
    const expense = expenses.find(e => e.id === allocation.targetId);
    if (!expense || group.length < 2 || group.some(a => !a.itemId || a.excludedItemIds?.length || !expense.items.some(item => item.id === a.itemId) || toMinor(a.amount, "KRW") === null || toMinor(a.deductible, "KRW") === null)) return [allocation];
    const amount = group.reduce((sum, a) => sum + toMinor(a.amount, "KRW")!, 0);
    const deductible = group.reduce((sum, a) => sum + toMinor(a.deductible, "KRW")!, 0);
    if (!Number.isSafeInteger(amount) || !Number.isSafeInteger(deductible)) return [allocation];
    combined.add(allocation.targetId);
    return [{ ...allocation, itemId: "", amount: String(amount), deductible: String(deductible), excludedItemIds: expense.items.filter(item => !group.some(a => a.itemId === item.id)).map(item => item.id) }];
  });
}
export const operationSchema = operationInputSchema.safeExtend({
  createdVia: z.literal("mcp").optional(),
  id: text,
  revision: z.number().int().positive(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Operation = z.infer<typeof operationSchema>;
// Actual deposits remain in operationPostings; this amount is for income totals only.
export function incomeMinor(op: OperationInput): number {
  if (op.kind === "recovery" && op.recoverySurplusAsIncome) {
    const allocated = op.allocations.reduce((sum, allocation) => sum + (toMinor(allocation.amount, op.currency) ?? 0), 0);
    return Math.max(0, (toMinor(op.amount, op.currency) ?? 0) - allocated);
  }
  return op.kind === "income" && op.incomeCategory !== "loan" ? toMinor(op.amount, op.currency) ?? 0 : 0;
}
// A view of income only: recovery deposits are posted once by the original operation.
export function incomeOperations(operations: readonly Operation[]): Operation[] {
  return operations.flatMap(op => {
    if (op.kind === "income") return [op];
    const surplus = incomeMinor(op);
    if (surplus <= 0) return [];
    return [{ ...op, kind: "income" as const, incomeCategory: "other" as const, recoverySurplusAsIncome: undefined,
      title: `${op.title} · 정산 차액`, amount: (surplus / 10 ** currencyInfo(op.currency).digits).toFixed(currencyInfo(op.currency).digits) }];
  });
}
export type BookData = {
  gameCurrencies?: GameCurrency[];
  cards?: Card[];
  expenses: Expense[];
  assets: Asset[];
  operations: Operation[];
};
export function newOperation(
  kind: OperationKind,
  date: string,
): OperationInput {
  return {
    kind,
    title: operationLabels[kind],
    incomeCategory: "other",
    date,
    time: null,
    currency: "KRW",
    amount: kind === "statement" ? "" : "0",
    assetId: "",
    sourceId: "",
    parentId: "",
    memo: "",
    rows: [],
    allocations: [],
    card: "",
    month: date.slice(0, 7),
    start: date.slice(0, 7) + "-01",
    end: date,
    selected: [],
    deferred: [],
    fee: "0",
    feeChecked: false,
    verified: false,
    payment: null,
    cancelRoute: "exclude",
    template: null,
  };
}
export function newRow(date: string, id: string): OperationRow {
  return {
    id,
    name: "",
    date,
    time: null,
    fromId: "",
    toId: "",
    amount: "0",
    received: "0",
    baseAmount: "",
    discount: "0",
    baseReceived: "",
    bonus: "0",
    rate: "",
    action: "board",
    route: "",
  };
}
export function installmentRowId(expenseId: string, installmentNumber: number) {
  return `installment:${expenseId}/${installmentNumber}`;
}
export function statementReferencesExpense(op: Operation, expenseId: string) {
  return op.selected.some(id => statementRowMatchesExpense(id, expenseId)) || op.deferred.some(id => statementRowMatchesExpense(id, expenseId));
}
export function statementRowMatchesExpense(rowId: string, expenseId: string) {
  if (rowId === expenseId) return true;
  const prefix = `installment:${expenseId}/`;
  return rowId.startsWith(prefix) && /^[1-9]\d*$/.test(rowId.slice(prefix.length));
}
export function cancelledOnStatement(id: string, ops: readonly Operation[]) {
  return ops.some(o => o.kind === "statement" && o.verified && o.preWithdrawalCancelled?.some(rowId => statementRowMatchesExpense(rowId, id)));
}
export function cancelled(id: string, ops: readonly Operation[]) {
  return cancelledOnStatement(id, ops) || ops.some((o) => o.kind === "cancel" && o.sourceId === id && o.cancelScope !== "partial");
}
// Records without a scope are legacy full cancellations, including zero-amount exclusions.
export function cancellationAmount(e: Expense, ops: readonly Operation[], route?: OperationInput["cancelRoute"]) {
  // A billed sale stays on its issued statement. Only the unfiltered consumption
  // calculation treats it as fully cancelled; the original bill still includes it.
  if (!route && cancelledOnStatement(e.id, ops)) return cardAmount(e) ?? 0;
  const cancellations = ops.filter(o => o.kind === "cancel" && o.sourceId === e.id && (!route || o.cancelRoute === route));
  if (e.installmentMonths && !route && cancellations.some(o => o.cancelScope === "full" && o.cancelRoute !== "exclude")) return cardAmount(e) ?? 0;
  if (cancellations.some(o => o.cancelScope === undefined)) return cardAmount(e) ?? 0;
  return cancellations.reduce((sum, o) => sum + (toMinor(o.amount, "KRW") ?? 0), 0);
}
export function remainingCardAmount(e: Expense, ops: readonly Operation[]) {
  const original = cardAmount(e);
  return original === null ? null : original - cancellationAmount(e, ops);
}
export function cancellationConsumption(e: Expense, ops: readonly Operation[]) {
  const original = consumptionKrw(e), approved = cardAmount(e);
  if (cancelled(e.id, ops)) return original;
  if (original === null || !approved) return 0;
  // Shared and mixed-principal purchases keep their existing consumption proportions.
  return Number((BigInt(original) * BigInt(cancellationAmount(e, ops)) + BigInt(Math.floor(approved / 2))) / BigInt(approved));
}
export function normalizeTransitOperation<T extends OperationInput>(input: T): T {
  if (input.kind !== "transit" || input.journey === undefined) return input;
  const rows = transitEvents(input.journey).map(event => ({
    ...newRow(input.date, event.id), name: event.tap.place, action: event.action,
    route: transitRoute(event.vehicle), time: event.tap.time, amount: String(transitFare(event.tap).total),
  }));
  return { ...input, rows, amount: String(transitTotals(input.journey).total), time: input.journey[0]?.board.time ?? null };
}
export function insuranceRecovered(id: string, ops: readonly Operation[]) {
  return ops
    .filter((o) => o.kind === "insurance")
    .flatMap((o) => o.allocations)
    .filter((a) => a.targetId === id)
    .reduce((s, a) => s + (toMinor(a.amount, "KRW") ?? 0), 0);
}
export function netConsumption(e: Expense, ops: readonly Operation[]) {
  const original = consumptionKrw(e);
  return cancelled(e.id, ops)
    ? 0
    : original === null
      ? null
      : original - (cancellationConsumption(e, ops) ?? 0) - insuranceRecovered(e.id, ops);
}
export function sharedRemaining(
  e: Expense,
  ops: readonly Operation[],
  excludeId = "",
) {
  if (cancelled(e.id, ops)) return 0;
  const otherShare = (toMinor(e.paidAmount, e.currency) ?? 0) - ownMinor(e);
  const approved = cardAmount(e);
  const cancelledShare = approved ? Number((BigInt(otherShare) * BigInt(cancellationAmount(e, ops)) + BigInt(Math.floor(approved / 2))) / BigInt(approved)) : 0;
  return (
    otherShare - cancelledShare -
    ops
      .filter((o) => o.kind === "recovery" && o.id !== excludeId)
      .flatMap((o) => o.allocations)
      .filter((a) => a.targetId === e.id)
      .reduce((s, a) => s + (toMinor(a.amount, e.currency) ?? 0), 0)
  );
}
export function tollRemaining(
  op: Operation,
  row: OperationRow,
  ops: readonly Operation[],
  excludeId = "",
) {
  return (
    (toMinor(row.amount, "KRW") ?? 0) -
    ops
      .filter((o) => o.kind === "toll-payment" && o.id !== excludeId)
      .flatMap((o) => o.allocations)
      .filter((a) => a.targetId === `${op.id}/${row.id}`)
      .reduce((s, a) => s + (toMinor(a.amount, "KRW") ?? 0), 0)
  );
}
// 수정 중인 출금은 제외해서 그 출금에 연결된 이용 항목도 다시 선택할 수 있게 한다.
export function tollPaymentTargets(ops: readonly Operation[], excludeId = "") {
  return ops.filter(op => op.kind === "toll").flatMap(op => op.rows.map(row => ({
    id: `${op.id}/${row.id}`,
    title: `${op.date}${op.time ? ` ${op.time}` : " · 시각 미확인"} · ${op.title} · ${row.name}`,
    remaining: tollRemaining(op, row, ops, excludeId),
    currency: "KRW" as const,
  }))).filter(target => target.remaining > 0);
}
export function cardAmount(e: Expense): number | null {
  return e.currency === "KRW"
    ? toMinor(e.paidAmount, "KRW")
    : e.krwAmount === null
      ? null
      : toMinor(e.krwAmount, "KRW");
}
export type Installment = {
  rowId: string;
  installmentNumber: number;
  amount: number | null;
  suggestedAmount: number | null;
  remainingBefore: number | null;
  status: "scheduled" | "billed" | "paid" | "cancelled" | "stopped";
  statement?: Operation;
};

export function installmentSchedule(expense: Expense, operations: readonly Operation[]): Installment[] {
  const months = expense.installmentMonths;
  if (!months) return [];
  const approved = cardAmount(expense);
  let remaining = approved === null ? null : approved - cancellationAmount(expense, operations, "exclude");
  const statements = new Map<string, Operation>();
  let closed = false;
  for (const op of operations) {
    if (op.kind === "statement" && op.verified && op.card === expense.paymentMethod) {
      for (const id of op.selected) if (statementRowMatchesExpense(id, expense.id)) statements.set(id, op);
    }
    if (op.kind === "cancel" && op.sourceId === expense.id && op.cancelScope !== "partial") closed = true;
  }
  let cancelledBeforeWithdrawal = false;
  const schedule: Installment[] = [];
  for (let n = 1; n <= months; n++) {
    const rowId = installmentRowId(expense.id, n);
    const statement = statements.get(rowId);
    const suggestedAmount = remaining === null ? null : Math.ceil(remaining / (months - n + 1));
    const saved = statement?.installmentAmounts?.find(entry => entry.rowId === rowId);
    const amount = saved ? toMinor(saved.amount, "KRW") : suggestedAmount;
    const marked = statement?.preWithdrawalCancelled?.includes(rowId);
    let status: Installment["status"] = "scheduled";
    if (cancelledBeforeWithdrawal || (closed && !statement)) status = "stopped";
    else if (marked) status = "cancelled";
    else if (statement) status = statement.payment ? "paid" : "billed";
    schedule.push({ rowId, installmentNumber: n, amount, suggestedAmount, remainingBefore: remaining, status, statement });
    if (marked) cancelledBeforeWithdrawal = true;
    remaining = remaining === null || amount === null ? null : remaining - amount;
  }
  return schedule;
}

export function installmentRefundableAmount(expense: Expense, operations: readonly Operation[], excludeId = "", asOf?: string) {
  const paid = installmentSchedule(expense, operations).reduce((sum, row) => {
    if (row.status !== "paid" || !row.statement?.payment || (asOf && row.statement.payment.date > asOf)) return sum;
    return sum + (row.amount ?? 0) - statementDiscount(row.statement, row.rowId);
  }, 0);
  const settled = operations.filter(o => o.kind === "cancel" && o.sourceId === expense.id &&
    o.id !== excludeId && o.cancelRoute !== "exclude" && (!asOf || o.date <= asOf))
    .reduce((sum, o) => sum + (toMinor(o.amount, "KRW") ?? 0), 0);
  return paid - settled;
}

function validateInstallmentSettlement(op: Operation, expense: Expense, operations: readonly Operation[]) {
  if (op.cancelScope !== "full") throw new Error("이미 납부한 할부 회차의 환급은 구매 전체 취소로 기록해 주세요.");
  const schedule = installmentSchedule(expense, operations);
  if (schedule.some(row => row.status === "billed" && (row.amount ?? 0) > statementDiscount(row.statement!, row.rowId)))
    throw new Error("아직 납부하지 않은 회차는 해당 명세서에서 출금 전 매출취소 여부를 먼저 확인해 주세요.");
  const paid = schedule.flatMap(row => row.status === "paid" && row.statement?.payment ? [row.statement] : []);
  if (!paid.length || paid.some(s => s.payment!.date > op.date))
    throw new Error("이미 납부한 할부 회차를 확인한 뒤 실제 취소일을 입력해 주세요.");
  const value = toMinor(op.amount, "KRW");
  if (!value || value > installmentRefundableAmount(expense, operations, op.id, op.date))
    throw new Error("할부 환급액은 실제 납부액에서 이미 기록한 환급·취소전표를 뺀 금액 이내여야 해요.");
  if (op.cancelRoute === "credit" && paid.some(statement => statement.month >= op.month))
    throw new Error("할부 취소전표는 납부한 회차의 명세서 다음 달 이후에 반영해 주세요.");
}

type StatementRow = {
  id: string; title: string; date: string; amount: number | null; href: string; carried: boolean;
  canCancelBeforeWithdrawal: boolean;
  installmentNumber?: number; installmentMonths?: number; approvedAmount?: number | null;
  suggestedAmount?: number | null; remainingBefore?: number | null;
};

export function statementRows(
  input: OperationInput,
  book: BookData,
  ownId = "",
): StatementRow[] {
  const claimed = new Set(
    book.operations
      .filter((o) => o.kind === "statement" && o.id !== ownId && o.verified)
      .flatMap((o) => o.selected),
  );
  const entries = book.expenses
    .filter(
      (e) =>
        e.paymentKind === "card" &&
        e.paymentMethod === input.card &&
        e.paymentDate <= input.end,
    )
    .filter(
      (e) =>
        !book.operations.some(
          (c) =>
            c.kind === "cancel" &&
            c.sourceId === e.id &&
            c.cancelRoute === "exclude" && c.cancelScope !== "partial",
        ),
    )
    .flatMap((e): StatementRow[] => {
      const approved = cardAmount(e);
      const href = `/transactions/${e.id}`;
      if (e.installmentMonths) {
        const schedule = installmentSchedule(e, book.operations);
        const next = schedule.find(row => !row.statement || row.statement.id === ownId || row.statement.month >= input.month);
        if (!next || next.status === "stopped" || (next.statement && next.statement.id !== ownId)) return [];
        const override = input.installmentAmounts?.find(entry => entry.rowId === next.rowId);
        const amount = next.suggestedAmount === null ? null : override ? toMinor(override.amount, "KRW") : next.suggestedAmount;
        const carried = book.operations.some(op => op.kind === "statement" && op.verified && op.month < input.month &&
          op.card === e.paymentMethod && op.deferred.includes(next.rowId));
        return [{
          id: next.rowId, title: e.title, date: e.paymentDate, href, amount, carried,
          installmentNumber: next.installmentNumber, installmentMonths: e.installmentMonths,
          approvedAmount: approved, suggestedAmount: next.suggestedAmount, remainingBefore: next.remainingBefore,
          canCancelBeforeWithdrawal: amount !== null && amount > 0,
        }];
      }
      const amount = approved === null ? null : approved - cancellationAmount(e, book.operations, "exclude");
      return [{
        id: e.id, title: e.title, date: e.paymentDate, amount, href,
        carried: e.paymentDate < input.start,
        canCancelBeforeWithdrawal: amount !== null && amount > 0 &&
          !book.operations.some(o => o.kind === "cancel" && o.sourceId === e.id && o.cancelRoute !== "exclude"),
      }];
    });
  const slips = book.operations
    .filter(
      (o) =>
        o.kind === "cancel" &&
        o.cancelRoute === "credit" &&
        o.month <= input.month &&
        book.expenses.find((e) => e.id === o.sourceId)?.paymentMethod ===
          input.card,
    )
    .map((o) => ({
      id: `cancel:${o.id}`,
      title: `${o.title} · 취소전표`,
      date: o.date,
      amount: -(toMinor(o.amount, "KRW") ?? 0),
      href: `/records/${o.id}`,
      carried: false,
      canCancelBeforeWithdrawal: false,
    }));
  const topups = book.operations.filter(o => o.kind === "transfer").flatMap(o => o.rows
    .filter(r => r.cardId && book.cards?.find(c => c.id === r.cardId)?.name === input.card && r.date <= input.end)
    .map(r => {
      const amount = toMinor(r.amount, "KRW");
      return { id: `transfer:${o.id}/${r.id}`, title: `${o.title} · ${r.name || "카드 충전"}`, date: r.date,
        amount, href: `/records/${o.id}`, carried: r.date < input.start, canCancelBeforeWithdrawal: amount !== null && amount > 0 };
    }));
  return [...entries, ...slips, ...topups]
    .filter((r) => !claimed.has(r.id))
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
}
export function statementDiscount(input: OperationInput, rowId: string) {
  return toMinor(input.billingDiscounts?.find(d => d.rowId === rowId)?.amount ?? "0", "KRW") ?? 0;
}
// An installment carried on an older bill can already belong to a later one.
// Keep that link in read-only history without offering it for selection again.
export function deferredInstallmentHistory(statement: Operation, book: BookData, rows: StatementRow[]): StatementRow[] {
  const visible = new Set(rows.map(row => row.id));
  const missing = new Set(statement.deferred.filter(id => id.startsWith("installment:") && !visible.has(id)));
  if (!missing.size) return [];
  return book.expenses.filter(e => e.installmentMonths && e.paymentMethod === statement.card).flatMap(e =>
    installmentSchedule(e, book.operations).filter(row => missing.has(row.rowId)).map(row => {
      const saved = statement.installmentAmounts?.find(entry => entry.rowId === row.rowId);
      return {
        id: row.rowId, title: e.title, date: e.paymentDate, href: `/transactions/${e.id}`,
        amount: saved ? toMinor(saved.amount, "KRW") : row.suggestedAmount,
        installmentNumber: row.installmentNumber, installmentMonths: e.installmentMonths,
        approvedAmount: cardAmount(e), carried: false, canCancelBeforeWithdrawal: false,
      };
    })
  );
}
export function statementTotal(input: OperationInput, rows: ReturnType<typeof statementRows>) {
  return rows.filter(row => input.selected.includes(row.id))
    .reduce((sum, row) => sum + (row.amount ?? 0) - statementDiscount(input, row.id), toMinor(input.fee, "KRW") ?? 0);
}
export function statementCancellationTotal(input: OperationInput, rows: ReturnType<typeof statementRows>) {
  return rows.filter(row => row.canCancelBeforeWithdrawal && input.selected.includes(row.id) && input.preWithdrawalCancelled?.includes(row.id))
    .reduce((sum, row) => sum + (row.amount ?? 0) - statementDiscount(input, row.id), 0);
}
export function statementWithdrawalAmount(input: OperationInput, rows: ReturnType<typeof statementRows>) {
  const billed = signedMinor(input.amount, "KRW");
  return billed === null ? null : billed - statementCancellationTotal(input, rows);
}
export type Posting = {
  id: string;
  referenceId?: string;
  assetId: string;
  date: string;
  time: string | null;
  amount: number;
  title: string;
  href: string;
  order: number;
};
export function operationPostings(
  ops: readonly Operation[],
  assets: readonly Asset[],
): Posting[] {
  const result: Posting[] = [];
  for (const op of ops) {
    const add = (
      assetId: string,
      value: string,
      sign: number,
      date = op.date,
      time = op.time,
      suffix = "",
      title = op.title,
      order = op.parentId ? -1 : 0,
      referenceId = op.id,
    ) => {
      const asset = assets.find((a) => a.id === assetId);
      if (asset)
        result.push({
          id: `${op.id}/${suffix}`,
          assetId,
          date,
          time,
          amount: sign * (toMinor(value, asset.currency) ?? 0),
          title,
          href: `/records/${op.id}`,
          order,
          referenceId,
        });
    };
    if (["income", "recovery", "insurance"].includes(op.kind))
      add(op.assetId, op.amount, 1);
    if (op.kind === "toll-payment") add(op.assetId, op.amount, -1);
    if (op.kind === "transfer")
      op.rows.forEach((r, i) => {
        if (!r.cardId) add(
          r.fromId,
          r.amount,
          -1,
          r.date,
          r.time,
          `${i}-out`,
          `${op.title} · ${r.name || i + 1} 출금`,
          op.parentId ? -1 : i,
          `transfer:${op.id}/${r.id}`,
        );
        add(
          r.toId,
          r.received,
          1,
          r.date,
          r.time,
          `${i}-in`,
          `${op.title} · ${r.name || i + 1} 입금`,
          op.parentId ? -1 : i,
          `transfer:${op.id}/${r.id}`,
        );
      });
    if (op.kind === "transit" && op.transitFunding) {
      const funding = op.transitFunding;
      add(funding.fromId, funding.amount, -1, funding.date, funding.time, "funding-out", `${op.title} · 교통카드 자동 충전 출금`, -2);
      add(op.assetId, funding.amount, 1, funding.date, funding.time, "funding-in", `${op.title} · 교통카드 자동 충전 입금`, -2);
    }
    if (op.kind === "transit")
      op.rows.forEach((r, i) =>
        add(
          op.assetId,
          r.amount,
          -1,
          r.date,
          r.time,
          String(i),
          `${op.title} · ${r.name}`,
          i,
          `operation:${op.id}`,
        ),
      );
    if (
      (op.kind === "statement" ||
        (op.kind === "cancel" && op.cancelRoute === "refund")) &&
      op.payment
    )
      add(
        op.payment.assetId,
        op.payment.amount,
        op.kind === "statement" ? -1 : 1,
        op.payment.date,
        op.payment.time,
      );
  }
  return result;
}
export function operationExpenses(ops: readonly Operation[]): Expense[] {
  const result: Expense[] = [];
  for (const op of ops) {
    let paid: string | null = null,
      date = op.date;
    if (op.kind === "transit" || op.kind === "toll") paid = op.amount;
    if (op.kind === "statement" && op.payment && Number(op.fee) > 0) {
      paid = op.fee;
      date = op.payment.date;
    }
    if (paid === null) continue;
    result.push({
      ...newExpense(date),
      id: `operation:${op.id}`,
      title: op.kind === "statement" ? `${op.card} · 연회비` : op.title,
      paidAmount: paid,
      category: op.kind === "statement" ? "other" : "transport",
      paymentMethod:
        op.kind === "statement"
          ? op.card
          : op.kind === "toll"
            ? "후불 하이패스"
            : "선불교통카드",
      paymentKind: "stored",
      paymentDate: op.kind === "transit" ? op.transitPaymentDate ?? date : date,
      time: op.kind === "statement" ? op.payment?.time ?? null : op.kind === "transit" && op.transitPaymentDate && op.transitPaymentDate !== op.date ? null : op.time,
      useTime: op.kind === "statement" ? op.payment?.time ?? null : op.time,
      useKind: op.kind === "statement" ? "period" : "once",
      useEnd: op.kind === "statement" ? date : null,
      revision: op.revision,
      createdAt: op.createdAt,
      updatedAt: op.updatedAt,
    });
  }
  return result;
}
export function consumptionRecords(
  expenses: Expense[],
  ops: Operation[],
): Expense[] {
  return [
    ...expenses.map((e) => {
      const net = netConsumption(e, ops);
      return net === null
        ? e
        : {
            ...e,
            // The derived payment amount already excludes principal. Remove its
            // weights to avoid excluding it twice in daily/monthly consumption.
            items: e.category === "mixed" ? e.items.filter(item => item.category !== "loan") : e.items,
            currency: "KRW" as const,
            paidAmount: String(net),
            shared: false,
            ownAmount: null,
            krwAmount: null,
          };
    }),
    ...operationExpenses(ops),
  ];
}
export function expenseHref(id: string) {
  return id.startsWith("operation:")
    ? `/records/${id.slice(10)}`
    : `/transactions/${id}`;
}

// 모든 연결을 검증한 뒤 같은 파일에 저장합니다. 금액은 최소 단위로 비교합니다.
export function validateOperations(book: BookData, verifyingId?: string) {
  const fail = (message: string): never => {
    throw new Error(message);
  };
  const money = (v: string, c: Currency) => {
    const n = toMinor(v, c);
    return n === null ? fail(`${c} 금액을 확인해 주세요: ${v}`) : n;
  };
  const asset = (id: string, currency?: Currency) => {
    const a = book.assets.find((a) => a.id === id);
    if (!a || (currency && a.currency !== currency))
      return fail("자산이 없거나 통화가 다릅니다.");
    return a;
  };
  const expense = (id: string) =>
    book.expenses.find((e) => e.id === id) ??
    fail("연결할 원지출을 찾을 수 없어요.");
  for (const entry of [...book.expenses, ...book.operations.flatMap(o => o.kind === "template" && o.template ? [o.template] : [])]) {
    if (entry.paymentKind === "debit") {
      const debit = book.cards?.find(c => c.id === entry.debitCardId && c.kind === "debit");
      const account = book.assets.find(a => a.id === debit?.assetId && a.kind === "account");
      if (!debit || !account || entry.assetId !== account.id || entry.currency !== account.currency || entry.paymentMethod !== debit.name) fail("체크카드와 연결 계좌를 다시 선택해 주세요.");
    } else if (entry.debitCardId) fail("체크카드 결제 방식을 선택해 주세요.");
    if (entry.paymentKind === "card" && book.cards?.some(c => c.kind === "debit" && c.name === entry.paymentMethod)) fail("체크카드는 신용카드 승인으로 기록할 수 없어요.");
  }
  for (const e of book.expenses) {
    const seen = new Set([e.id]);
    let ref = e.orderReference;
    while (ref) {
      if (seen.has(ref))
        fail("순서 기준이 서로를 가리켜요. 기준 거래를 바꿔 주세요.");
      seen.add(ref);
      ref = book.expenses.find((x) => x.id === ref)?.orderReference ?? null;
    }
    if (e.valuationRate !== null && rateUnits(e.valuationRate) === null)
      fail("고정 평가 환율을 확인해 주세요.");
  }
  for (const op of book.operations) {
    if (op.kind !== "statement" && op.preWithdrawalCancelled?.length) fail("출금 전 매출취소는 카드 명세서에만 기록할 수 있어요.");
    if (op.kind !== "statement" && op.installmentAmounts?.length) fail("할부 회차 금액은 카드 명세서에 입력해 주세요.");
    if (op.recoverySurplusAsIncome && op.kind !== "recovery") fail("정산 차액의 기타 수입 처리는 분담금 회수에만 사용할 수 있어요.");
    if (new Set(op.rows.map((r) => r.id)).size !== op.rows.length)
      fail("행 ID가 중복되었어요.");
    if (op.kind === "income") {
      asset(op.assetId, op.currency);
      money(op.amount, op.currency);
    }
    if (op.kind === "transfer") {
      if (!op.rows.length) fail("자산 이동 단계를 추가해 주세요.");
      for (const row of op.rows) {
        const from = row.cardId ? null : asset(row.fromId), to = asset(row.toId);
        if (row.debitCardId !== undefined) {
          const debit = book.cards?.find(c => c.id === row.debitCardId && c.kind === "debit");
          if (row.cardId !== undefined || !debit || !from || from.kind !== "account" || from.id !== debit.assetId) fail("충전할 체크카드와 연결 출금 계좌를 확인해 주세요.");
        }
        if (row.cardId && (row.fromId || !book.cards?.some(c => c.id === row.cardId && c.kind !== "debit"))) fail("충전할 신용카드를 다시 선택해 주세요.");
        if (from?.id === to.id) fail("출발·도착 자산을 다르게 선택해 주세요.");
        const sourceCurrency = from?.currency ?? "KRW";
        money(row.amount, sourceCurrency);
        money(row.received, to.currency);
        const discounts = transferDiscounts(row);
        if (new Set(discounts.map(d => d.id)).size !== discounts.length)
          fail("할인 ID가 중복되었어요.");
        const discountTotal = discounts.reduce((sum, d) => {
          if (!d.name.trim()) fail("할인 이름을 입력해 주세요.");
          return sum + money(d.amount, sourceCurrency);
        }, 0);
        if (row.baseAmount !== "" || row.baseReceived !== "" || discounts.length > 0) {
          if (
            money(row.baseAmount, sourceCurrency) -
              discountTotal !==
            money(row.amount, sourceCurrency)
          )
            fail("기준 교환 금액 − 할인 합계는 실제 출금액과 같아야 해요.");
          if (
            money(row.baseReceived, to.currency) +
              money(row.bonus, to.currency) !==
            money(row.received, to.currency)
          )
            fail("기본 수령량 + 보너스는 최종 수령량과 같아야 해요.");
          if (row.rate === "" || rateUnits(row.rate) === null)
            fail("평가 환율을 입력해 주세요.");
        } else if (row.rate !== "" && rateUnits(row.rate) === null)
          fail("평가 환율을 확인해 주세요.");
      }
    }
    if (["recovery", "insurance", "toll-payment"].includes(op.kind)) {
      asset(op.assetId, op.currency);
      if (op.kind !== "recovery" && op.currency !== "KRW")
        fail("보험금·하이패스 정산은 원화로 입력해 주세요.");
      if (!op.allocations.length) fail("정산할 항목을 추가해 주세요.");
      if (
        new Set(op.allocations.map((a) => `${a.targetId}/${a.itemId}`)).size !==
        op.allocations.length
      )
        fail("같은 정산 항목이 중복되었어요.");
      let sum = 0;
      for (const a of op.allocations) {
        sum += money(a.amount, op.currency);
        money(a.deductible, "KRW");
        if (op.kind === "toll-payment") {
          const target = book.operations.find(
            (o) =>
              o.kind === "toll" &&
              o.rows.some((r) => `${o.id}/${r.id}` === a.targetId),
          );
          if (!target) fail("하이패스 원항목을 찾을 수 없어요.");
          const row = target!.rows.find(
            (r) => `${target!.id}/${r.id}` === a.targetId,
          )!;
          if (tollRemaining(target!, row, book.operations) < 0)
            fail("하이패스 출금이 기관별 미정산액을 초과했어요.");
        } else {
          const e = expense(a.targetId);
          if (
            cancelled(e.id, book.operations) &&
            money(a.amount, op.currency) > 0
          )
            fail("취소된 거래의 정산을 먼저 정정해 주세요.");
          if (op.kind === "recovery") {
            if (
              !e.shared ||
              e.currency !== op.currency ||
              sharedRemaining(e, book.operations) < 0
            )
              fail("분담금 귀속액이 미정산액을 초과하거나 통화가 달라요.");
          }
          if (op.kind === "insurance") {
            if (
              e.category !== "medical" ||
              ownKrw(e) === null ||
              insuranceRecovered(e.id, book.operations) > ownKrw(e)!
            )
              fail("의료비의 확정 본인 소비 범위에서 보험금을 배분해 주세요.");
            if (a.itemId && !e.items.some((i) => i.id === a.itemId))
              fail("연결한 의료비 상품을 찾을 수 없어요.");
            const excluded = a.excludedItemIds ?? [];
            if (a.itemId && excluded.length) fail("기존 상품별 배분은 거래 전체로 변경한 뒤 비해당 항목을 선택해 주세요.");
            if (new Set(excluded).size !== excluded.length || excluded.some(itemId => !e.items.some(item => item.id === itemId))) fail("비해당 의료비 항목이 중복되었거나 원거래에서 없어졌어요. 다시 선택해 주세요.");
            if (excluded.length > 0 && excluded.length === e.items.length && receiptSummary(e).status === "matched" && money(a.amount, "KRW") > 0) fail("모든 항목을 비해당으로 선택한 의료비에는 보험금을 배분할 수 없어요.");
          }
        }
      }
      const received = money(op.amount, op.currency);
      if (op.kind === "recovery" && op.recoverySurplusAsIncome && sum > received)
        fail("분담금 귀속액이 실제 수령액을 초과해요.");
      if (!(op.kind === "recovery" && op.recoverySurplusAsIncome) && sum !== received)
        fail("실제 입출금액과 귀속액 합계가 일치해야 정산할 수 있어요.");
    }
    if (op.kind === "transit" || op.kind === "toll") {
      if (op.currency !== "KRW" || !op.rows.length)
        fail("교통 내역은 원화로, 최소 한 구간 이상 입력해 주세요.");
      if (op.kind === "transit") {
        const a = asset(op.assetId, "KRW");
        if (a.kind !== "transport" && a.kind !== "stored") fail("교통카드 자산을 선택해 주세요.");
        if (op.journey !== undefined) {
          validateTransitLegs(op.journey);
          const projected = normalizeTransitOperation(op);
          if (JSON.stringify(projected.rows) !== JSON.stringify(op.rows) || projected.amount !== op.amount || projected.time !== op.time)
            fail("교통 구간과 승하차·총액이 일치하지 않아요.");
        }
        if (op.transitFunding) {
          const f = op.transitFunding;
          asset(f.fromId, "KRW");
          if (f.fromId === op.assetId || money(f.amount, "KRW") <= 0) fail("충전 출발 자산과 금액을 확인해 주세요.");
          if (parseDateQuery(f.date) === null || !validTransitTime(f.time)) fail("충전 날짜·시각을 확인해 주세요.");
        }
      }
      let sum = 0;
      for (const row of op.rows) {
        if (!row.name.trim()) fail("정류장·역 또는 기관명을 입력해 주세요.");
        sum += money(row.amount, "KRW");
        if (op.kind === "transit" && row.date !== op.date)
          fail("대중교통 여정의 날짜와 각 사건 날짜가 같아야 해요.");
      }
      if (sum !== money(op.amount, "KRW"))
        fail("교통 총액과 세부 운임 합계가 일치해야 해요.");
    }
    if (op.kind === "cancel") {
      const e = expense(op.sourceId);
      if (e.paymentKind !== "card")
        fail("카드 승인 거래에서 취소를 시작해 주세요.");
      if (e.installmentMonths && op.cancelRoute !== "exclude") {
        validateInstallmentSettlement(op, e, book.operations);
      } else {
        // Earlier pre-bill partial exclusions may coexist with the cancellation
        // of the remaining billed sale. Validate those exclusions against the original approval.
        const others = book.operations.filter(o => o.id !== op.id && !(op.cancelRoute === "exclude" && o.kind === "statement") &&
          !(e.installmentMonths && o.kind === "cancel" && o.cancelRoute !== "exclude"));
        if (op.cancelRoute !== "exclude" && cancelledOnStatement(e.id, others)) fail("명세서에서 이미 출금 전 매출취소를 반영한 승인이에요.");
        if (op.cancelScope !== "partial" && cancelled(e.id, others)) fail("이미 전액 취소가 연결되어 있어요.");
        const remaining = remainingCardAmount(e, others);
        const unpricedDeletion = op.cancelScope === "full" && op.cancelRoute === "exclude" && (remaining === null || remaining === 0);
        if (!unpricedDeletion && (op.cancelScope !== undefined || op.cancelRoute !== "exclude")) {
          const value = money(op.amount, "KRW");
          if (remaining === null || value <= 0 || value > remaining) fail(op.cancelScope === "partial" ? "취소금액은 남은 승인금액 이내여야 해요." : "전액 취소 금액은 남은 승인금액과 같아야 해요.");
          if (op.cancelScope !== "partial" && value !== remaining) fail("전액 취소 금액은 남은 승인금액과 같아야 해요.");
          if (op.cancelScope === "partial" && value === remaining && !cancelled(e.id, others)) fail("남은 금액 전체를 취소하려면 전액 취소를 선택해 주세요.");
        }
        const billed = book.operations.find(
          (o) =>
            o.kind === "statement" && o.verified && o.selected.some(id => statementRowMatchesExpense(id, e.id)),
        );
        if (e.installmentMonths && billed && op.id === verifyingId)
          fail("청구된 할부는 해당 명세서에서 출금 전 취소를 표시하거나 납부 후 환급을 기록해 주세요.");
        if (e.installmentMonths && op.cancelScope === "partial") {
          const partials = book.operations.filter(o => o.cancelScope === "partial");
          if ((cardAmount(e) ?? 0) - cancellationAmount(e, partials, "exclude") < e.installmentMonths)
            fail("부분 취소 후 남은 할부 원금은 각 회차에 1원 이상 배분할 수 있어야 해요.");
        }
        if (op.cancelRoute === "exclude" && billed?.payment && (op.id === verifyingId || op.date > billed.payment.date))
          fail(
            "이미 납부한 승인은 납부 후 처리 방식을 선택해 주세요.",
          );
        if (op.cancelRoute !== "exclude" && !billed?.payment)
          fail("납부 후 취소는 원승인의 실제 납부를 먼저 연결해 주세요.");
        if (op.cancelScope !== undefined && op.date < (op.cancelRoute === "exclude" ? e.paymentDate : billed!.payment!.date)) fail("취소일은 승인일 또는 실제 납부일 이후여야 해요.");
        if (op.cancelScope !== undefined && op.cancelRoute === "credit" && op.month <= billed!.month) fail("취소매출은 원명세서 다음 달 이후에 반영해 주세요.");
      }
      if (op.cancelScope !== undefined && op.cancelRoute === "credit" && op.month < op.date.slice(0, 7)) fail("취소매출 반영 월은 취소일보다 앞설 수 없어요.");
      if (op.cancelScope === "partial" && (netConsumption(e, book.operations) ?? 0) < 0) fail("취소 후 소비보다 보험금이 커요. 보험금 배분을 먼저 정정해 주세요.");
      if (
        op.cancelRoute === "credit" &&
        !/^\d{4}-(0[1-9]|1[0-2])$/.test(op.month)
      )
        fail("취소전표 반영 월을 확인해 주세요.");
      if (op.payment) {
        if (op.cancelRoute !== "refund")
          fail("계좌 환급 방식에서만 입금을 연결할 수 있어요.");
        asset(op.payment.assetId, "KRW");
        if (money(op.payment.amount, "KRW") !== money(op.amount, "KRW"))
          fail("실제 환급액을 확인해 주세요.");
      }
    }
    if (op.kind === "statement") {
      if (book.cards?.some(c => c.name === op.card && c.kind === "debit")) fail("체크카드 결제는 신용카드 명세서에 포함하지 않아요.");
      if (
        !op.card.trim() ||
        op.start > op.end ||
        !/^\d{4}-(0[1-9]|1[0-2])$/.test(op.month)
      )
        fail("카드·명세서 월·이용기간을 확인해 주세요.");
      if (
        book.operations.some(
          (o) =>
            o.id !== op.id &&
            o.kind === "statement" &&
            o.card === op.card &&
            o.month === op.month,
        )
      )
        fail("같은 카드·월의 명세서가 있어요.");
      const rows = statementRows(op, book, op.id);
      const overrides = op.installmentAmounts ?? [];
      if (new Set(overrides.map(entry => entry.rowId)).size !== overrides.length)
        fail("같은 할부 회차의 청구 원금이 중복되었어요.");
      for (const override of overrides) {
        const value = money(override.amount, "KRW");
        if (op.verified ? !op.selected.includes(override.rowId) : op.id !== verifyingId) continue;
        const row = rows.find(candidate => candidate.id === override.rowId);
        if (!row?.installmentNumber || !row.installmentMonths || row.remainingBefore == null)
          throw new Error("원화가 확정된 할부 회차의 청구 원금을 확인해 주세요.");
        const laterMonths = row.installmentMonths - row.installmentNumber;
        if (value <= 0 || value > row.remainingBefore - laterMonths)
          fail("이번 회차와 남은 각 회차에 1원 이상의 할부 원금을 배분해 주세요.");
        if (laterMonths === 0 && value !== row.remainingBefore)
          fail("마지막 할부 회차는 남은 원금과 일치해야 해요.");
      }
      if (
        new Set(op.selected).size !== op.selected.length ||
        op.selected.some((id) => op.deferred.includes(id))
      )
        fail("검산 항목과 이월 항목이 중복되었어요.");
      if (
        op.verified && op.selected.some(
          (id) => !rows.some((r) => r.id === id && r.amount !== null),
        )
      )
        fail("이미 다른 명세서에서 확인했거나 원화 미확정인 항목이에요.");
      const total = signedMinor(op.amount, "KRW");
      if (total === null && (op.verified || op.payment)) fail("명세서 총액을 확인해 주세요.");
      const fee = money(op.fee, "KRW");
      const discounts = op.billingDiscounts ?? [];
      if (new Set(discounts.map(d => d.rowId)).size !== discounts.length)
        fail("같은 항목의 청구할인이 중복되었어요.");
      const cancellations = op.preWithdrawalCancelled ?? [];
      if (new Set(cancellations).size !== cancellations.length)
        fail("같은 항목의 출금 전 매출취소가 중복되었어요.");
      for (const rowId of cancellations) {
        if (!op.selected.includes(rowId) || op.deferred.includes(rowId))
          fail("출금 전 매출취소는 이번 명세서에서 체크한 승인에만 표시해 주세요.");
        // Other records may claim or change a draft's candidates. Its owner can clear stale rows when reopening.
        if ((op.verified || op.id === verifyingId) && !rows.find(row => row.id === rowId)?.canCancelBeforeWithdrawal)
          fail("출금 전 매출취소는 원화가 확정된 승인에만 표시할 수 있어요. 다른 취소 처리도 확인해 주세요.");
      }
      for (const discount of discounts) {
        const value = money(discount.amount, "KRW");
        // Drafts can outlive their candidates. Only checked rows affect a verified bill.
        if (op.verified && op.selected.includes(discount.rowId)) {
          const row = rows.find(r => r.id === discount.rowId);
          if (!row || row.amount === null || row.amount <= 0 || value > row.amount)
            fail("청구할인은 원화 확정 승인금액 이내로 입력해 주세요.");
        }
      }
      if (op.verified) {
        if (fee > 0 && !op.feeChecked) fail("연회비도 개별 대조해 주세요.");
        if (
          op.id === verifyingId &&
          rows.some(
            (r) => !op.selected.includes(r.id) && !op.deferred.includes(r.id),
          )
        )
          fail("명세서에 없는 항목은 다음 청구로 이월해 주세요.");
        const sum = statementTotal(op, rows);
        if (sum !== total)
          fail("체크한 승인 − 청구할인 + 취소전표·연회비 합계와 명세서 총액이 다릅니다.");
      }
      if (op.payment) {
        asset(op.payment.assetId, "KRW");
        const expected = statementWithdrawalAmount(op, rows);
        if (
          !op.verified ||
          expected === null || expected < 0 ||
          money(op.payment.amount, "KRW") !== expected
        )
          fail("검산 완료 후 명세서 총액에서 출금 전 매출취소를 뺀 금액과 같은 실제 납부액을 연결해 주세요.");
      }
    }
    if (op.kind === "template" && !op.template)
      fail("템플릿의 원거래가 필요해요.");
  }
}

// 대표 날짜에 맞춰 두었던 단계만 함께 이동합니다. 개별 지정 날짜는 보존합니다.
export function changeOperationDate(value: OperationInput, date: string): OperationInput {
  return { ...value, date, rows: value.rows.map(r =>
    value.kind === "transit" || (value.kind === "transfer" && r.date === value.date) ? { ...r, date } : r) };
}
export function transferOrderWarning(value: OperationInput): boolean {
  return value.kind === "transfer" && value.rows.some((row, i) => {
    const prev = value.rows[i - 1];
    return prev && (row.date < prev.date || (row.date === prev.date && row.time !== null && prev.time !== null && row.time < prev.time));
  });
}
