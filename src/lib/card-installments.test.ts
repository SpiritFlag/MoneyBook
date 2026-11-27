import assert from "node:assert/strict";
import test from "node:test";
import { newAsset } from "./asset";
import { newExpense, type Expense } from "./expense";
import {
  deferredInstallmentHistory, installmentRefundableAmount, installmentRowId, installmentSchedule,
  newOperation, statementRows, validateOperations, type BookData, type Operation,
} from "./operations";

const date = "2026-09-10";
const meta = { revision: 1, createdAt: date, updatedAt: date };
const purchase: Expense = {
  ...newExpense(date), ...meta, id: "monitor", title: "모니터", paymentMethod: "카드",
  paidAmount: "100000", installmentMonths: 3,
};
const row = (number: number) => installmentRowId(purchase.id, number);
function statement(month: string, extra: Partial<Operation> = {}): Operation {
  return {
    ...newOperation("statement", month + "-15"), ...meta, id: month, card: "카드",
    start: date, verified: true, amount: "0", ...extra,
  };
}
const book = (...operations: Operation[]): BookData => ({ assets: [], expenses: [purchase], operations });

test("원 단위 할부 배분과 실제 회차 보정은 총 승인액을 보존한다", () => {
  assert.deepEqual(installmentSchedule(purchase, []).map(r => r.amount), [33334, 33333, 33333]);
  const first = statement("2026-10", {
    selected: [row(1)], amount: "33300", installmentAmounts: [{ rowId: row(1), amount: "33300" }],
  });
  const second = statement("2026-11", { selected: [row(2)], amount: "33340", installmentAmounts: [{ rowId: row(2), amount: "33340" }] });
  assert.doesNotThrow(() => validateOperations(book(second, first)));
  assert.deepEqual(installmentSchedule(purchase, [second, first]).map(r => r.amount), [33300, 33340, 33360]);
  const last = statement("2026-12", { selected: [row(3)], amount: "33350", installmentAmounts: [{ rowId: row(3), amount: "33350" }] });
  assert.throws(() => validateOperations(book(last, first, second)), /마지막 할부 회차/);
  for (const amount of ["0", "99999", "100000", "1.5"]) {
    assert.throws(() => validateOperations(book({ ...first, amount, installmentAmounts: [{ rowId: row(1), amount }] })));
  }
});

test("이월 기록은 나중에 납부한 회차를 다시 선택지에 노출하지 않고 당시 명세서에서 볼 수 있다", () => {
  const carried = statement("2026-10", { deferred: [row(1)] });
  const first = statement("2026-11", { selected: [row(1)], amount: "33334" });
  const saved = book(carried, first);
  const selectable = statementRows(carried, saved, carried.id);
  assert.deepEqual(selectable, []);
  assert.deepEqual(deferredInstallmentHistory(carried, saved, selectable).map(r => r.id), [row(1)]);
  assert.equal(statementRows(first, saved, first.id)[0].carried, true);
  assert.equal(statementRows(statement("2026-12"), saved)[0].carried, false);
  assert.deepEqual(statementRows(statement("2026-12"), saved).map(r => r.id), [row(2)]);
});

test("검산된 회차 건너뛰기·중복·청구 월 역전·과거 취소 후 추가 청구를 거부한다", () => {
  const first = statement("2026-10", { selected: [row(1)], amount: "33334" });
  const second = statement("2026-11", { selected: [row(2)], amount: "33333" });
  for (const operations of [
    [second], [first, { ...second, selected: [row(1)], amount: "33334" }],
    [{ ...first, month: "2026-12" }, second],
    [{ ...first, preWithdrawalCancelled: [row(1)] }, second],
  ]) assert.throws(() => validateOperations(book(...operations)));
  const draft = { ...first, verified: false, preWithdrawalCancelled: [row(1)] };
  assert.equal(statementRows(second, book(draft))[0].id, row(1));
});

test("원화 미확정 할부와 임시저장 보정값은 실제 원금과 청구를 확정하지 않는다", () => {
  const foreign = { ...purchase, currency: "USD" as const, paidAmount: "90", krwAmount: null };
  const input = statement("2026-10", { selected: [row(1)], amount: "1", installmentAmounts: [{ rowId: row(1), amount: "1" }] });
  const ledger = { ...book(input), expenses: [foreign] };
  assert.deepEqual(installmentSchedule(foreign, []).map(r => r.amount), [null, null, null]);
  assert.equal(statementRows(input, ledger, input.id)[0].amount, null);
  assert.throws(() => validateOperations(ledger));
  const draft = { ...input, verified: false };
  assert.equal(installmentRefundableAmount(purchase, [draft]), 0);
  assert.deepEqual(installmentSchedule(purchase, [draft]).map(r => r.amount), [33334, 33333, 33333]);
});

test("할부 중도 전액취소는 이미 납부한 할인 후 원금만 환급·취소전표로 나눠 정산한다", () => {
  const first = statement("2026-10", {
    selected: [row(1)], amount: "32000", billingDiscounts: [{ rowId: row(1), amount: "1334" }],
    payment: { assetId: "bank", amount: "32000", date: "2026-10-20", time: null },
  });
  const second = statement("2026-11", { selected: [row(2)], amount: "33333" });
  const refund: Operation = { ...newOperation("cancel", "2026-11-20"), ...meta, id: "refund",
    sourceId: purchase.id, cancelScope: "full", cancelRoute: "refund", amount: "20000" };
  const credit: Operation = { ...refund, id: "credit", date: "2026-11-21", month: "2026-12",
    cancelRoute: "credit", amount: "12000" };
  const ledger = book(first, second, refund, credit);
  ledger.assets.push({ ...newAsset(date), ...meta, id: "bank", name: "계좌" });
  assert.throws(() => validateOperations(ledger), /납부하지 않은 회차/);
  second.preWithdrawalCancelled = [row(2)];
  assert.doesNotThrow(() => validateOperations(ledger));
  assert.equal(installmentRefundableAmount(purchase, ledger.operations), 0);
  assert.deepEqual(installmentSchedule(purchase, ledger.operations).map(r => r.status), ["paid", "cancelled", "stopped"]);
  for (const invalid of [
    { ...credit, amount: "12001" },
    { ...credit, date: "2026-10-19" },
    { ...credit, month: "2026-10" },
    { ...credit, cancelScope: "partial" as const },
  ]) assert.throws(() => validateOperations({ ...ledger, operations: [first, second, refund, invalid] }));
});

test("첫 청구 전 부분취소는 남은 원금을 나누고 이어서 잔액을 전부 취소할 수 있다", () => {
  const partial: Operation = { ...newOperation("cancel", date), ...meta, id: "partial",
    sourceId: purchase.id, cancelRoute: "exclude", cancelScope: "partial", amount: "40000" };
  const full: Operation = { ...partial, id: "remaining", cancelScope: "full", amount: "60000" };
  assert.deepEqual(installmentSchedule(purchase, [partial]).map(r => r.amount), [20000, 20000, 20000]);
  assert.doesNotThrow(() => validateOperations(book(partial, full)));
  assert.throws(() => validateOperations(book({ ...partial, amount: "99999" })), /각 회차에 1원/);
});
