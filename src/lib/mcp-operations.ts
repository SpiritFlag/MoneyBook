import { z } from "zod";
import { toMinor } from "./expense";
import { RepositoryError, type Book, type createBookRepository } from "./expense-repository";
import { cancelled, newOperation, newRow, normalizeTransitOperation, operationInputSchema, type OperationInput } from "./operations";
import { transitEvents, transitFare, transitVehicleSchema } from "./transit";
import { transitAssets } from "./transit-assets";

type Repository = ReturnType<typeof createBookRepository>;
const { date, time, title, memo, incomeCategory } = operationInputSchema.shape;
const id = z.string().min(1).max(80);
const amount = z.string().max(18).regex(/^\d+(?:\.\d+)?$/).describe("Decimal string in the asset's unit.");
const won = z.string().regex(/^\d{1,13}$/).refine(v => toMinor(v, "KRW") !== null);
const name = z.string().trim().min(1).max(120);
const common = {
  date, title: title.optional(), memo: memo.default(""),
  allowDuplicate: z.boolean().default(false).describe("Only after confirming a similar entry represents a separate event."),
};
const timed = { ...common, time: time.default(null) };
const deposit = { ...timed, assetId: id, amount };

function asset(book: Book, assetId: string) {
  const entry = book.assets.find(a => a.id === assetId && !a.hidden);
  if (!entry) throw new RepositoryError("사용할 수 있는 자산을 선택해 주세요.", 400);
  return entry;
}

function base(kind: OperationInput["kind"], input: { date: string; time?: string | null; title?: string; memo: string }) {
  const value = newOperation(kind, input.date);
  return { ...value, title: input.title ?? value.title, time: input.time ?? null, memo: input.memo };
}

function sameTime(a: string | null, b: string | null) {
  return a === null || b === null || a.slice(0, 5) === b.slice(0, 5);
}

// A candidate is a prompt for confirmation, not a uniqueness constraint. Compare actual
// transfer steps, including top-ups already recorded as part of another expense.
function similar(book: Book, input: OperationInput) {
  return book.operations.find(previous => {
    if (previous.kind !== input.kind) return false;
    if (input.kind === "transfer") {
      return input.rows.some(row => previous.rows.some(old =>
        row.date === old.date && sameTime(row.time, old.time) && row.fromId === old.fromId &&
        row.cardId === old.cardId && row.toId === old.toId &&
        Number(row.amount) === Number(old.amount) && Number(row.received) === Number(old.received)));
    }
    return input.date === previous.date && sameTime(input.time, previous.time) &&
      input.assetId === previous.assetId && input.currency === previous.currency &&
      toMinor(input.amount, input.currency) === toMinor(previous.amount, previous.currency);
  });
}

function recordTool<S extends z.ZodObject>(
  description: string, schema: S, build: (book: Book, input: z.infer<S>) => OperationInput,
) {
  return {
    description, schema,
    async execute(book: Book, repository: Repository, input: z.infer<S>, id: string) {
      const value = build(book, input);
      if (!input.allowDuplicate && !book.operations.some(op => op.id === id)) {
        const candidate = similar(book, value);
        if (candidate) throw new RepositoryError(`비슷한 기록이 있어요 (operations/${candidate.id}). 다른 거래임을 확인한 경우에만 allowDuplicate를 지정해 주세요.`, 409);
      }
      // Always create. The repository accepts an identical retry but never overwrites an existing ID.
      const records = await repository.saveOperation(value, id, null);
      const saved = records.find(op => op.id === id)!;
      return {
        collection: "operations", id, revision: saved.revision, kind: saved.kind, title: saved.title, date: saved.date,
        ...(saved.kind === "transfer" ? { rows: saved.rows.map(({ id, fromId, cardId, debitCardId, toId, amount, received }) =>
          ({ id, fromId, cardId, debitCardId, toId, amount, received })) } : { currency: saved.currency, amount: saved.amount }),
      };
    },
  };
}

const recordIncome = recordTool(
  "Record one actual deposit in the selected asset's currency. Loan principal is not earned income.",
  z.strictObject({ ...deposit, title, incomeCategory }),
  (book, input) => ({
    ...base("income", input), incomeCategory: input.incomeCategory, amount: input.amount,
    assetId: input.assetId, currency: asset(book, input.assetId).currency,
  }),
);

const recordRecovery = recordTool(
  "Record a received shared-expense reimbursement. Allocate to original expenses (targetId) in the same currency. Only count retained change as income when explicitly requested.",
  z.strictObject({
    ...deposit, allocations: z.array(z.strictObject({ targetId: id, amount })).min(1).max(100),
    recoverySurplusAsIncome: z.boolean().default(false),
  }),
  (book, input) => {
    const currency = asset(book, input.assetId).currency;
    if (input.allocations.some(a => (toMinor(a.amount, currency) ?? 0) <= 0))
      throw new RepositoryError("분담금 귀속액은 해당 통화로 0보다 크게 입력해 주세요.", 400);
    return {
      ...base("recovery", input), amount: input.amount, assetId: input.assetId, currency,
      recoverySurplusAsIncome: input.recoverySurplusAsIncome,
      allocations: input.allocations.map(a => ({ ...a, itemId: "", deductible: "0" })),
    };
  },
);

const transferRow = z.strictObject({
  name: name.optional(), date: date.optional(), time: time.optional(),
  fromId: id.optional(), cardId: id.optional(), debitCardId: id.optional(), toId: id,
  amount, received: amount.optional().describe("Required for different currencies. Omit only for an equal transfer."),
  rate: z.string().regex(/^\d{1,9}(?:\.\d{1,8})?$/).optional(),
  baseAmount: amount.optional(), baseReceived: amount.optional(), bonus: amount.optional(),
  discounts: z.array(z.strictObject({ name, amount })).max(30).optional(),
}).refine(row => [row.fromId, row.cardId, row.debitCardId].filter(Boolean).length === 1,
  "출발 자산, 신용카드, 체크카드 중 하나만 선택해 주세요.");

const recordTransfer = recordTool(
  "Record asset transfers or top-ups (not spending). Each row has one source: fromId, credit cardId (KRW), or debitCardId. Supply baseAmount, baseReceived and KRW valuation rate for bonuses/discounts.",
  z.strictObject({ ...timed, rows: z.array(transferRow).min(1).max(100) }),
  (book, input) => {
    const rows = input.rows.map((row, i) => {
      const fromId = row.debitCardId
        ? book.cards.find(c => c.id === row.debitCardId && c.kind === "debit")?.assetId
        : row.fromId;
      const currency = row.cardId ? "KRW" : asset(book, fromId ?? "").currency;
      const to = asset(book, row.toId);
      if (currency !== to.currency && row.received === undefined)
        throw new RepositoryError("통화가 다른 이동은 실제 수령량을 입력해 주세요.", 400);
      if (row.bonus !== undefined && !row.baseReceived)
        throw new RepositoryError("보너스와 함께 기본 수령량을 입력해 주세요.", 400);
      const rowDate = row.date ?? input.date;
      return {
        ...newRow(rowDate, `step-${i + 1}`), name: row.name ?? "",
        time: row.time === undefined && rowDate === input.date ? input.time : row.time ?? null,
        fromId: fromId ?? "", cardId: row.cardId, debitCardId: row.debitCardId, toId: row.toId,
        amount: row.amount, received: row.received ?? row.amount, rate: row.rate ?? "",
        baseAmount: row.baseAmount ?? "", baseReceived: row.baseReceived ?? "", bonus: row.bonus ?? "0",
        discounts: row.discounts?.map((d, index) => ({ ...d, id: `discount-${index + 1}` })),
      };
    });
    return { ...base("transfer", input), rows };
  },
);

const recordToll = recordTool(
  "Record deferred toll usage in KRW by operator. This records consumption and leaves withdrawal pending.",
  z.strictObject({
    ...timed, amount: won.optional().describe("Optional total to verify against the sum of operator charges."),
    rows: z.array(z.strictObject({ name, amount: won })).min(1).max(100),
  }),
  (_book, input) => {
    const total = input.rows.reduce((sum, row) => sum + toMinor(row.amount, "KRW")!, 0);
    return {
      ...base("toll", input), amount: input.amount ?? String(total),
      rows: input.rows.map((row, i) => ({ ...newRow(input.date, `operator-${i + 1}`), ...row })),
    };
  },
);

const vehicle = transitVehicleSchema.strict().extend({
  number: transitVehicleSchema.shape.number.default(""),
  municipality: transitVehicleSchema.shape.municipality.default(""),
});
const tap = z.strictObject({
  place: name, time: time.default(null),
  base: won.optional(), distance: won.optional(), special: won.optional(), cause: name.optional(),
});
function transitTap(t: z.infer<typeof tap>) {
  return { ...t, base: t.base ?? "", distance: t.distance ?? "", special: t.special ?? "", cause: t.cause ?? "" };
}
const leg = z.strictObject({
  vehicle, board: tap, alight: tap,
  transfers: z.array(z.strictObject({ vehicle, tap, gatePassed: z.boolean() })).max(10).default([]),
});

const recordTransit = recordTool(
  "Record one public transit journey in KRW, with optional actual automatic top-up. Provide vehicle group/route, bus number and municipality if applicable, board/alight places, per-tap fares and any rail transfers. Specify zero explicitly for a free journey.",
  z.strictObject({
    ...common, assetId: id, journey: z.array(leg).min(1).max(20),
    amount: won.optional().describe("Optional total to verify against all tap fares."),
    transitFunding: z.strictObject({ fromId: id, amount: won, date, time: time.default(null) }).optional(),
    transitPaymentDate: date.optional(),
  }),
  (book, input) => {
    if (!transitAssets([asset(book, input.assetId)], book.operations).length)
      throw new RepositoryError("교통카드 자산을 선택해 주세요.", 400);
    if (input.transitFunding) asset(book, input.transitFunding.fromId);
    const journey = input.journey.map((leg, i) => ({
      id: `leg-${i + 1}`, vehicle: leg.vehicle, board: transitTap(leg.board), alight: transitTap(leg.alight),
      transfers: leg.transfers.map((transfer, j) => {
        const tap = transitTap(transfer.tap);
        if (!transfer.gatePassed && transitFare(tap).total > 0)
          throw new RepositoryError("게이트를 통과하지 않은 환승에 운임을 입력할 수 없어요.", 400);
        return { ...transfer, id: `change-${i + 1}-${j + 1}`, tap };
      }),
    }));
    const value = normalizeTransitOperation({
      ...base("transit", input), journey, assetId: input.assetId,
      transitPaymentDate: input.transitPaymentDate, transitFunding: input.transitFunding,
    });
    if (input.amount !== undefined && toMinor(input.amount, "KRW") !== toMinor(value.amount, "KRW"))
      throw new RepositoryError("교통 총액과 승하차·환승 운임 합계가 달라요.", 400);
    if (input.amount === undefined && !transitEvents(journey).some(({ tap }) => tap.base || tap.distance || tap.special))
      throw new RepositoryError("실제 운임을 입력해 주세요. 무료 이용은 0원으로 기록할 수 있어요.", 400);
    return value;
  },
);

const confirmSchema = z.strictObject({ expenseId: id, revision: z.number().int().positive(), krwAmount: won });
const confirmKrwAmount = {
  description: "Set only the missing final KRW amount of a foreign credit-card authorization. Use the expense revision from get_record and the actual billed KRW amount. Never estimate.",
  schema: confirmSchema,
  async execute(book: Book, repository: Repository, input: z.infer<typeof confirmSchema>, requestId: string) {
    const expense = book.expenses.find(e => e.id === input.expenseId);
    if (!expense) throw new RepositoryError("원지출을 찾을 수 없어요.", 404);
    if (expense.revision !== input.revision) throw new RepositoryError("원지출이 변경됐어요. 최신 거래를 다시 확인해 주세요.", 409);
    if (expense.krwAmount !== null) throw new RepositoryError("이미 원화 금액이 확정된 거래예요.", 409);
    if (expense.paymentKind !== "card" || !["USD", "JPY", "EUR", "HKD", "MYR"].includes(expense.currency) ||
      book.gameCurrencies.some(c => c.code === expense.currency) || expense.assetId || expense.topup || expense.loanPayment ||
      cancelled(expense.id, book.operations) || book.operations.some(o => o.parentId === expense.id))
      throw new RepositoryError("취소되지 않은 외화 신용카드 승인만 원화 금액을 확정할 수 있어요.", 400);
    const records = await repository.save({ ...expense, krwAmount: input.krwAmount }, expense.id, input.revision);
    const saved = records.find(e => e.id === expense.id)!;
    return {
      collection: "expenses", requestId, id: saved.id, revision: saved.revision, title: saved.title,
      currency: saved.currency, paidAmount: saved.paidAmount, krwAmount: saved.krwAmount,
    };
  },
};

export const operationTools = {
  record_transfer: recordTransfer,
  record_transit: recordTransit,
  record_toll: recordToll,
  record_income: recordIncome,
  record_recovery: recordRecovery,
  confirm_krw_amount: confirmKrwAmount,
};
