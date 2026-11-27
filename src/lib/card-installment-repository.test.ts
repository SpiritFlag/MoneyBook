import assert from "node:assert/strict";
import test from "node:test";
import { newAsset } from "./asset";
import { newExpense } from "./expense";
import { createBookRepository, storedSchema, type Book } from "./expense-repository";
import {
  installmentRefundableAmount, installmentRowId, installmentSchedule, netConsumption,
  newOperation, operationPostings, statementRows, type OperationInput,
} from "./operations";

const purchaseDate = "2026-11-28";
const metadata = { revision: 1, createdAt: purchaseDate, updatedAt: purchaseDate };
const first = installmentRowId("monitor", 1);
const second = installmentRowId("monitor", 2);

async function ledger() {
  let book: Book = {
    version: 1, assets: [{ ...newAsset(purchaseDate), ...metadata, id: "bank", name: "계좌", kind: "account" }],
    cards: [], expenses: [], loans: [], operations: [], gameCurrencies: [],
  };
  const repository = createBookRepository({
    read: async () => structuredClone(book),
    transact: async action => action(structuredClone(book), async value => { book = storedSchema.parse(value); }),
  });
  await repository.save({ ...newExpense(purchaseDate), title: "모니터", paymentMethod: "카드", paidAmount: "600000", installmentMonths: 3 }, "monitor", null);
  return { repository, read: () => structuredClone(book) };
}

function statement(month: string, patch: Partial<OperationInput>): OperationInput {
  const date = month + "-28";
  return { ...newOperation("statement", date), card: "카드", start: month + "-01", end: date, month, verified: true, ...patch };
}
const payment = (date: string, amount: string) => ({ date, time: null, assetId: "bank", amount });

test("이월한 회차는 한번만 확정되고 보정한 원금은 재저장·재시도·다음 회차까지 보존된다", async () => {
  const { repository, read } = await ledger();
  await repository.saveOperation(statement("2026-11", { amount: "0", deferred: [first] }), "nov", null);
  const december = statement("2026-12", { selected: [first], amount: "200001", installmentAmounts: [{ rowId: first, amount: "200001" }] });
  await repository.saveOperation({ ...december, verified: false }, "dec", null);
  assert.deepEqual(installmentSchedule(read().expenses[0], read().operations).map(row => row.status), ["scheduled", "scheduled", "scheduled"]);
  await repository.saveOperation(december, "dec", 1);
  await repository.saveOperation({ ...december, installmentAmounts: undefined, payment: payment("2026-12-28", "200001") }, "dec", 2);
  const january = statement("2027-01", { selected: [second], amount: "200000" });
  await repository.saveOperation(january, "jan", null);
  await repository.saveOperation(january, "jan", null);
  const book = read();
  assert.deepEqual(book.operations.find(o => o.id === "jan")?.installmentAmounts, [{ rowId: second, amount: "200000" }]);
  assert.deepEqual(installmentSchedule(book.expenses[0], book.operations).map(row => row.amount), [200001, 200000, 199999]);
  assert.deepEqual(operationPostings(book.operations, book.assets).map(p => p.amount), [-200001]);
  assert.equal(netConsumption(book.expenses[0], book.operations), 600000);
  await assert.rejects(repository.save({ ...book.expenses[0], installmentMonths: 6 }, "monitor", 1), /검산/);
  await assert.rejects(repository.moveToTrash("expense", "monitor", 1), /연결/);
  assert.deepEqual(read(), book);
});

test("2회차 출금 전 취소 후 1회차의 할인 후 실납부액만 계좌 환급·취소전표로 나누어 한 번씩 정산한다", async () => {
  const { repository, read } = await ledger();
  await repository.saveOperation(statement("2026-12", { selected: [first], amount: "199000", billingDiscounts: [{ rowId: first, amount: "1000" }], payment: payment("2026-12-28", "199000") }), "dec", null);
  await repository.saveOperation(statement("2027-01", { selected: [second], amount: "200000", preWithdrawalCancelled: [second] }), "jan", null);
  let book = read();
  assert.deepEqual(installmentSchedule(book.expenses[0], book.operations).map(row => row.status), ["paid", "cancelled", "stopped"]);
  assert.equal(installmentRefundableAmount(book.expenses[0], book.operations), 199000);
  assert.equal(netConsumption(book.expenses[0], book.operations), 0);
  const cancel: OperationInput = { ...newOperation("cancel", "2027-01-29"), title: "모니터 취소", sourceId: "monitor", cancelScope: "full", cancelRoute: "refund", amount: "99000", payment: payment("2027-01-29", "99000") };
  await repository.saveOperation(cancel, "refund", null);
  const slip: OperationInput = { ...cancel, amount: "100000", cancelRoute: "credit", month: "2027-02", payment: null };
  await assert.rejects(repository.saveOperation({ ...slip, amount: "100001" }, "tooMuch", null), /환급/);
  await repository.saveOperation(slip, "credit", null);
  const february = statement("2027-02", { selected: ["cancel:credit"], amount: "-100000" });
  assert.deepEqual(statementRows(february, read()).map(row => [row.id, row.amount]), [["cancel:credit", -100000]]);
  await repository.saveOperation(february, "feb", null);
  book = read();
  assert.equal(installmentRefundableAmount(book.expenses[0], book.operations), 0);
  assert.deepEqual(operationPostings(book.operations, book.assets).map(p => p.amount).sort((a, b) => a - b), [-199000, 99000]);
  assert.equal(book.operations.find(o => o.id === "jan")?.amount, "200000");
  assert.equal(netConsumption(book.expenses[0], book.operations), 0);
});

test("청구한 할부를 원승인 삭제로 지울 수 없고, 구매 전체 취소 후에는 이전에 열어 둔 다음 회차도 청구할 수 없다", async () => {
  const { repository, read } = await ledger();
  const december = statement("2026-12", { selected: [first], amount: "200000" });
  await repository.saveOperation(december, "dec", null);
  const cancel: OperationInput = { ...newOperation("cancel", "2027-01-12"), title: "모니터 취소", sourceId: "monitor", cancelScope: "full", cancelRoute: "exclude", amount: "600000" };
  await assert.rejects(repository.saveOperation(cancel, "delete", null), /이미 청구/);
  await repository.saveOperation({ ...december, payment: payment("2026-12-28", "200000") }, "dec", 1);
  const january = statement("2027-01", { selected: [second], amount: "200000" });
  await repository.saveOperation({ ...january, verified: false }, "jan", null);
  await repository.saveOperation({ ...cancel, cancelRoute: "refund", amount: "200000", payment: payment("2027-01-12", "200000") }, "refund", null);
  const closed = read();
  await assert.rejects(repository.saveOperation(january, "jan", 1), /청구할 수 없는 할부 회차/);
  assert.deepEqual(read(), closed);
});
