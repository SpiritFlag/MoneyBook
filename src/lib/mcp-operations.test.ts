import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { z } from "zod";
import { newAsset } from "./asset";
import { newExpense } from "./expense";
import { createBookRepository, storedSchema, type Book } from "./expense-repository";
import { operationTools } from "./mcp-operations";
import { incomeMinor, newOperation, operationExpenses, operationPostings, sharedRemaining, statementRows, tollPaymentTargets } from "./operations";

const date = "2026-08-10";
const stamp = { revision: 1, createdAt: date, updatedAt: date };
const bank = { ...newAsset(date), ...stamp, name: "생활 통장", id: "bank" };
const credit = { ...stamp, id: randomUUID(), name: "여행 카드", issuer: "", kind: "credit" };
const debit = { ...credit, id: randomUUID(), name: "체크", kind: "debit", assetId: bank.id };
const meal = {
  ...newExpense(date), ...stamp, id: "meal", title: "식사", paymentMethod: credit.name,
  shared: true, ownAmount: "8500", paidAmount: "18000",
};
const foreign = { ...meal, id: "gift", shared: false, ownAmount: null, currency: "MYR", paidAmount: "10.40" };

function setup() {
  let book = storedSchema.parse({
    version: 1, expenses: [meal, foreign], cards: [credit, debit],
    assets: [
      bank, { ...bank, id: "bus", kind: "transport" }, { ...bank, id: "stored", kind: "stored" },
      { ...bank, id: "usd", currency: "USD" }, { ...bank, id: "off", hidden: true },
    ],
  });
  const repository = createBookRepository({
    async read() { return structuredClone(book); },
    transact(fn) { return fn(structuredClone(book), async next => { book = storedSchema.parse(next); }); },
  });
  async function save<S extends z.ZodObject>(
    tool: { schema: S; execute: (book: Book, repo: typeof repository, input: z.infer<S>, id: string) => Promise<unknown> },
    args: object, id: string = randomUUID(),
  ) {
    return tool.execute(book, repository, tool.schema.parse(args), id);
  }
  return { save, read: () => book, postings: () => operationPostings(book.operations, book.assets) };
}

const { record_transfer, record_transit, record_toll, record_income, record_recovery, confirm_krw_amount } = operationTools;

test("MCP 개별 금융 도구는 객체 스키마를 제공하고 범용 변경·취소·원거래 연결 입력을 받지 않는다", () => {
  for (const tool of Object.values(operationTools)) assert.equal(z.toJSONSchema(tool.schema, { io: "input" }).type, "object");
  const income = { title: "입금", date, amount: "100", assetId: bank.id };
  for (const unexpected of [{ kind: "cancel" }, { revision: 1 }, { id: meal.id }, { parentId: meal.id }, { payment: null }])
    assert.equal(record_income.schema.safeParse({ ...income, ...unexpected }).success, false);
  assert.equal(record_transfer.schema.safeParse({ date, rows: [{ fromId: "bank", toId: "bus", amount: "1", kind: "cancel" }] }).success, false);
  assert.equal(confirm_krw_amount.schema.safeParse({ expenseId: foreign.id, krwAmount: "1000" }).success, false);
  assert.equal(confirm_krw_amount.schema.safeParse({ expenseId: foreign.id, revision: 1, krwAmount: "1000", title: "교체" }).success, false);
});

test("입금의 같은 ID 재전송은 한 번만 반영하고 다른 내용과 유사 거래는 구분한다", async () => {
  const { save, read, postings } = setup();
  const input = { title: "급여", date, amount: "1200.10", assetId: "usd", incomeCategory: "employment" };
  const id = randomUUID();
  await save(record_income, input, id);
  await save(record_income, input, id);
  await assert.rejects(save(record_income, { ...input, amount: "999", allowDuplicate: true }, id), { status: 409 });
  await assert.rejects(save(record_income, { ...input, title: "다른 이름", amount: "1200.1" }), /allowDuplicate/);
  await assert.rejects(save(record_income, { ...input, amount: "1.111" }), { status: 400 });
  await assert.rejects(save(record_income, { ...input, assetId: "off" }), { status: 400 });
  assert.deepEqual(postings().map(p => p.amount), [120010]);
  assert.equal(read().operations[0].revision, 1);
  assert.equal(read().operations[0].incomeCategory, "employment");
  await save(record_income, { ...input, allowDuplicate: true, incomeCategory: "loan" });
  assert.equal(read().operations.length, 2);
  assert.equal(incomeMinor(read().operations.find(o => o.incomeCategory === "loan")!), 0);
});

test("다단계 충전은 신용 승인·체크 출금·할인·보너스·수령량을 구분하고 소비를 추가하지 않는다", async () => {
  const { save, read, postings } = setup();
  const rows = [
    { cardId: credit.id, toId: "stored", amount: "9000", received: "10500", baseAmount: "10000", baseReceived: "10000",
      bonus: "500", discounts: [{ name: "쿠폰", amount: "1000" }], rate: "1" },
    { debitCardId: debit.id, toId: "bus", amount: "3000", time: "12:15" },
    { fromId: "bank", toId: "usd", amount: "5000", received: "3.21", date: "2026-08-11" },
  ];
  const requestId = randomUUID();
  await save(record_transfer, { date, rows }, requestId);
  await save(record_transfer, { date, rows }, requestId);
  const book = read();
  assert.deepEqual(postings().map(p => p.amount), [10500, -3000, 3000, -5000, 321]);
  assert.equal(postings().at(-1)?.date, "2026-08-11");
  assert.equal(operationExpenses(book.operations).length, 0);
  assert.ok(statementRows({ ...newOperation("statement", date), card: credit.name }, book).some(row => row.amount === 9000));
  await assert.rejects(save(record_transfer, { date, rows: [rows[0]] }), /allowDuplicate/);
  for (const row of [
    { fromId: "bank", toId: "usd", amount: "120" },
    { ...rows[0], amount: "9100" }, { ...rows[1], toId: "off" }, { ...rows[0], cardId: debit.id },
    { fromId: "bank", toId: "bank", amount: "1" },
  ]) await assert.rejects(save(record_transfer, { date, rows: [row], allowDuplicate: true }), { status: 400 });
  assert.equal(read().operations.length, 1);
});

test("대중교통은 승차·환승·하차의 차감과 실제 자동 충전을 같은 기록에 둔다", async () => {
  const { save, read, postings } = setup();
  const vehicle = { group: "수도권 전철", route: "2호선" };
  const leg = {
    vehicle, board: { place: "승차", time: "09:00:15", base: "1500" }, alight: { place: "하차", time: "09:23", distance: "100" },
    transfers: [{ vehicle: { ...vehicle, route: "신분당선" }, gatePassed: true, tap: { place: "환승", special: "1000", cause: "추가 운임" } }],
  };
  const input = { date, assetId: "bus", journey: [leg], amount: "2600", transitFunding: { fromId: "bank", amount: "10000", date } };
  for (const invalid of [
    { ...input, assetId: "stored" }, { ...input, amount: "2601" }, { ...input, transitFunding: { ...input.transitFunding, fromId: "off" } },
    { ...input, journey: [{ ...leg, alight: { ...leg.alight, time: "08:00" } }] },
    { date, assetId: "bus", journey: [{ vehicle, board: { place: "승차" }, alight: { place: "하차" } }] },
  ]) await assert.rejects(save(record_transit, invalid), { status: 400 });
  assert.equal(postings().length, 0);
  const id = randomUUID();
  await save(record_transit, input, id);
  await save(record_transit, input, id);
  assert.deepEqual(postings().map(p => p.amount), [-10000, 10000, -1500, -1000, -100]);
  assert.equal(read().operations[0].time, "09:00:15");
  assert.equal(operationExpenses(read().operations)[0].paidAmount, "2600");
  await assert.rejects(save(record_transit, input), /allowDuplicate/);
});

test("하이패스는 기관별 미정산 이용으로 남기고 출금하지 않는다", async () => {
  const { save, read, postings } = setup();
  const rows = [{ name: "기관 가", amount: "1230" }, { name: "기관 나", amount: "120" }];
  await assert.rejects(save(record_toll, { date, rows, amount: "999" }), { status: 400 });
  await save(record_toll, { date, rows });
  assert.deepEqual(tollPaymentTargets(read().operations).map(target => target.remaining), [1230, 120]);
  assert.equal(operationExpenses(read().operations)[0].paidAmount, "1350");
  assert.equal(postings().length, 0);
});

test("분담금은 원거래에만 귀속하고 잔돈 수입은 명시한 경우에 한 번 반영한다", async () => {
  const { save, read, postings } = setup();
  const input = { date, assetId: "bank", amount: "10000", allocations: [{ targetId: meal.id, amount: "9500" }] };
  await assert.rejects(save(record_recovery, input), { status: 400 });
  await assert.rejects(save(record_recovery, { ...input, allocations: [{ targetId: meal.id, amount: "10000" }] }), { status: 400 });
  await assert.rejects(save(record_recovery, { ...input, allocations: [{ targetId: meal.id, amount: "0" }], recoverySurplusAsIncome: true }), { status: 400 });
  await save(record_recovery, { ...input, recoverySurplusAsIncome: true });
  assert.equal(sharedRemaining(read().expenses[0], read().operations), 0);
  assert.equal(incomeMinor(read().operations[0]), 500);
  assert.deepEqual(postings().map(p => p.amount), [10000]);
  await assert.rejects(save(record_recovery, { ...input, allowDuplicate: true, recoverySurplusAsIncome: true }), { status: 400 });
});

test("외화 승인 확정은 미확정 신용카드 원지출의 원화액만 변경하고 재확정과 오래된 수정을 거절한다", async () => {
  const { save, read, postings } = setup();
  const before = structuredClone(read());
  const args = { expenseId: foreign.id, revision: 1, krwAmount: "3600" };
  await assert.rejects(save(confirm_krw_amount, { ...args, revision: 2 }), { status: 409 });
  await assert.rejects(save(confirm_krw_amount, { ...args, expenseId: meal.id }), { status: 400 });
  await assert.rejects(save(confirm_krw_amount, { ...args, expenseId: "missing" }), { status: 404 });
  for (const changed of [{ paymentKind: "cash" }, { currency: "MCASH" }, { krwAmount: "0" }]) {
    const other = setup();
    Object.assign(other.read().expenses[1], changed);
    await assert.rejects(other.save(confirm_krw_amount, args), { status: "krwAmount" in changed ? 409 : 400 });
  }
  await save(confirm_krw_amount, args);
  const confirmed = read().expenses[1];
  assert.deepEqual(confirmed, { ...before.expenses[1], revision: 2, krwAmount: "3600", updatedAt: confirmed.updatedAt });
  assert.deepEqual(read().expenses[0], before.expenses[0]);
  assert.equal(read().operations.length, 0);
  assert.equal(postings().length, 0);
  await assert.rejects(save(confirm_krw_amount, { ...args, revision: 2, krwAmount: "3700" }), { status: 409 });
});
