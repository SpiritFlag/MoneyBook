import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { TransactionList } from "../components/transaction-list";
import { newExpense } from "./expense";
import { toSeoulExpense, type ExpenseTimeDraft } from "./expense-time";

function dailyText(changes: Partial<ExpenseTimeDraft>, date = "2026-12-10") {
  const expense = toSeoulExpense({
    ...newExpense("2026-12-10"), title: "야식", paidAmount: "85", paymentMethod: "현금",
    paymentTimeZone: "Asia/Kuching", time: "23:45", useTimeFollowsPayment: true, ...changes,
  });
  const transactions = [{ ...expense, id: "dinner", revision: 1, createdAt: "", updatedAt: "" }];
  return renderToStaticMarkup(createElement(TransactionList, { transactions, date }))
    .replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");
}

test("일일 내역은 자정을 넘은 한국 날짜를 구분하고 모르는 시각은 변환하지 않는다", () => {
  assert.match(dailyText({}), /말레이시아.*12\.10 23:45.*한국 12\.11 00:45/);
  assert.match(dailyText({ time: "03:59" }, "2026-12-09"), /말레이시아.*12\.10 03:59.*한국 12\.10 04:59/);
  assert.match(dailyText({ time: "04:00" }), /말레이시아.*04:00.*한국 05:00/);
  const unknown = dailyText({ time: null });
  assert.match(unknown, /말레이시아.*시각 미확인/);
  assert.doesNotMatch(unknown, /00:00|한국/);
  assert.doesNotMatch(dailyText({ paymentTimeZone: "Asia/Seoul" }), /말레이시아|한국/);
});

test("결제·이용이 같은 순간이더라도 시간대가 다르면 둘 다 보여준다", () => {
  const separate = dailyText({ time: "12:30", useTime: "13:30", useTimeZone: "Asia/Seoul", useTimeFollowsPayment: false });
  assert.match(separate, /이용 한국.*13:30.*결제 말레이시아.*12:30/);
  const prepaid = dailyText({ time: "12:30", useDate: "2026-12-12", useDateFollowsPayment: false });
  assert.match(prepaid, /결제 말레이시아.*이용 말레이시아.*12\.12 12:30/);
});
