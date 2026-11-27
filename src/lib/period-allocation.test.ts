import test from "node:test";
import assert from "node:assert/strict";
import { daySummary, monthAmount, newExpense, type ExpenseInput } from "./expense";
import { storedSchema } from "./expense-repository";
import { monthlyBook, monthlyQuerySchema } from "./mcp-queries";

function periodExpense(start: string, end: string, paidAmount = "120000"): ExpenseInput {
  return { ...newExpense(start), paidAmount, useKind: "period", useDate: start, useEnd: end, allocation: "period-months" };
}

test("이용 종료일이 다음 회차 시작일에 이르러야 다음 달에 배분한다", () => {
  const months = ["2027-01", "2027-02"];
  for (const [end, expected] of [
    ["2027-01-05", [120000, undefined]],
    ["2027-02-04", [120000, undefined]],
    ["2027-02-05", [60000, 60000]],
  ] as const) {
    const expense = periodExpense("2027-01-05", end);
    assert.deepEqual(months.map(month => monthAmount(expense, month)), expected, end);
  }
});

test("31일 시작 회차는 2월 말일에 열리고 3월에는 원래 시작일인 31일로 돌아간다", () => {
  for (const [year, lastFebruaryDay] of [[2027, 28], [2028, 29]] as const) {
    const months = [`${year}-01`, `${year}-02`, `${year}-03`];
    for (const [end, expected] of [
      [`02-${lastFebruaryDay - 1}`, [120000, undefined, undefined]],
      [`02-${lastFebruaryDay}`, [60000, 60000, undefined]],
      ["03-30", [60000, 60000, undefined]],
      ["03-31", [40000, 40000, 40000]],
    ] as const) {
      const expense = periodExpense(`${year}-01-31`, `${year}-${end}`);
      assert.deepEqual(months.map(month => monthAmount(expense, month)), expected, expense.useEnd ?? "");
    }
  }
});

test("11월 25일부터 다음 해 11월 1일까지의 수강료는 10월까지 12개월에 균등 배분한다", () => {
  const expense = periodExpense("2026-11-25", "2027-11-01", "945000");
  const months = ["2026-11", "2026-12", ...Array.from({ length: 10 }, (_, i) => `2027-${String(i + 1).padStart(2, "0")}`)];
  assert.deepEqual(months.map(month => monthAmount(expense, month)), Array(12).fill(78750));
  assert.equal(monthAmount(expense, "2027-11"), undefined);
});

test("a ski pass allocates across the calendar year without adding daily consumption", () => {
  const date = "2026-11-20";
  const book = storedSchema.parse({ version: 1, expenses: [{
    ...newExpense(date), id: "ski", revision: 1, createdAt: date, updatedAt: date,
    title: "Ski pass", paymentMethod: "Card", paidAmount: "300002",
    useKind: "period", useDate: "2026-12-15", useEnd: "2027-02-15", allocation: "period-months",
  }] });
  const [expense] = book.expenses;
  const months = ["2026-11", "2026-12", "2027-01", "2027-02", "2027-03"];
  assert.deepEqual(months.map(month => monthlyBook(book, monthlyQuerySchema.parse({ month })).totalKrw), [0, 100002, 100000, 100000, 0]);
  assert.equal(daySummary([expense], expense.useDate).total, 0);
  assert.equal(monthAmount({ ...expense, useEnd: "2026-12-31" }, "2026-12"), 300002);
  assert.deepEqual(months.map(month => monthAmount({ ...expense, currency: "USD", krwAmount: null }, month)), [undefined, null, null, null, undefined]);
});
