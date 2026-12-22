import assert from "node:assert/strict";
import test from "node:test";
import { bookDate } from "./date";
import { dailyExpenses, daySummary, monthAmount, newExpense, type Expense } from "./expense";
import { createBookRepository, storedSchema } from "./expense-repository";
import { checkExpenseTimes, formatLocalEvent, resolveLocal, toLocalDraft, toSeoulExpense, zoneChoices } from "./expense-time";
import { recurringDraft } from "./recurring";

const sabah = "Asia/Kuching";
const date = "2026-12-01";
function trip(time: string | null, zone = sabah, day = date): Expense {
  const input = toSeoulExpense({
    ...newExpense(day), title: "여행", paymentKind: "cash", paymentMethod: "현금", paidAmount: "1500",
    paymentTimeZone: zone, time, useTime: time, useTimeFollowsPayment: true,
  });
  return { ...input, id: zone + day + time, revision: 1, createdAt: day, updatedAt: day };
}

test("사바 새벽 4시가 한국 장부의 일·월 경계이며 거래 순서는 실제 시각을 따른다", () => {
  const before = trip("03:59"), after = trip("04:00"), korea = trip("04:30", "Asia/Seoul");
  const rows = [after, before, korea];
  assert.equal(before.time, "04:59");
  assert.equal(after.time, "05:00");
  assert.deepEqual(dailyExpenses(rows, "2026-11-30"), [korea, before]);
  assert.deepEqual(dailyExpenses(rows, date), [after]);
  assert.equal(daySummary(rows, date).total, 1500);
  assert.equal(monthAmount(before, "2026-11"), 1500);
  assert.equal(monthAmount(before, "2026-12"), undefined);
  assert.equal(monthAmount(after, "2026-12"), 1500);
});

test("현지 결제 원본과 한국 날짜의 연도 변경을 저장·수정 왕복 후에도 보존한다", () => {
  const row = trip("23:45", sabah, "2026-12-31");
  assert.equal(row.paymentDate, "2027-01-01");
  assert.equal(row.time, "00:45");
  assert.equal(bookDate(row.useDate, row.useTime), "2026-12-31");
  const saved = storedSchema.parse({ version: 1, expenses: [row] }).expenses[0];
  assert.deepEqual(saved.paymentLocal, { date: "2026-12-31", time: "23:45", timeZone: sabah });
  assert.deepEqual(saved.useLocal, saved.paymentLocal);
  assert.match(formatLocalEvent(saved, "payment")!, /사바.*2026-12-31 23:45.*한국 2027-01-01 00:45/);
  assert.deepEqual(toSeoulExpense(toLocalDraft(saved)), saved);
  const switched = toSeoulExpense({ ...toLocalDraft(saved), paymentTimeZone: "Asia/Seoul" });
  assert.equal(switched.time, "23:45");
  assert.equal(switched.paymentLocal, undefined);
  assert.equal(switched.useLocal, undefined);
});

test("통화와 무관하게 한국 사전 결제와 현지 이용을 별개로 귀속한다", () => {
  const row = toSeoulExpense({
    ...newExpense(date), time: "23:10", currency: "MYR",
    useDate: "2026-12-10", useTime: "08:30", useTimeZone: sabah,
    useDateFollowsPayment: false, useTimeFollowsPayment: false,
  });
  assert.equal(row.paymentLocal, undefined);
  assert.equal(row.time, "23:10");
  assert.equal(row.useTime, "09:30");
  assert.equal(row.useLocal?.time, "08:30");
  assert.equal(row.useDate, "2026-12-10");
  assert.doesNotThrow(() => checkExpenseTimes(row));
  const separate = toSeoulExpense({
    ...toLocalDraft(row), paymentTimeZone: sabah, time: "23:50",
    useTimeZone: "Asia/Seoul", useDateFollowsPayment: true, useTime: "17:00",
  });
  assert.equal(separate.paymentDate, "2026-12-02");
  assert.equal(separate.useDate, date);
  assert.equal(separate.useLocal, undefined);
  assert.doesNotThrow(() => checkExpenseTimes(separate));
});

test("날짜만 있으면 시각을 추정하지 않고 국내 기존 거래는 그대로 읽는다", () => {
  const unknown = trip(null);
  assert.equal(unknown.time, null);
  assert.equal(unknown.paymentDate, date);
  assert.equal(unknown.useLocal?.time, null);
  assert.match(formatLocalEvent(unknown, "use")!, /시각 미확인/);
  assert.equal(bookDate(unknown.useDate, unknown.useTime), date);
  const existing = newExpense(date);
  assert.equal(toLocalDraft(existing).paymentTimeZone, "Asia/Seoul");
  assert.equal(formatLocalEvent(existing, "payment"), null);
  assert.equal(JSON.stringify(toSeoulExpense(toLocalDraft(existing))), JSON.stringify(existing));
});

test("전 세계 시간대의 반시간·45분 시차, 서머타임 전환과 잘못된 입력을 검증한다", () => {
  assert.ok(zoneChoices().some(choice => choice.value === sabah));
  assert.deepEqual(resolveLocal(date, "13:00", "Asia/Kathmandu"), { date, time: "16:15" });
  assert.deepEqual(resolveLocal(date, "21:30", "Asia/Kolkata"), { date: "2026-12-02", time: "01:00" });
  assert.deepEqual(resolveLocal(date, "14:59", "America/New_York"), { date: "2026-12-02", time: "04:59" });
  assert.deepEqual(resolveLocal(date, "00:20", "Pacific/Kiritimati"), { date: "2026-11-30", time: "19:20" });
  assert.throws(() => resolveLocal("2026-03-08", "02:10", "America/New_York"), /존재하지/);
  assert.throws(() => resolveLocal("2026-11-01", "01:30", "America/New_York"), /두 번/);
  assert.throws(() => resolveLocal(date, null, "Asia/Invalid"), /시간대/);
  assert.throws(() => resolveLocal(date, "25:00", sabah), /시각/);
  assert.throws(() => resolveLocal("9999-12-31", "23:45", sabah), /범위/);
});

test("이용일이 다른 연결 시각은 각 날짜의 시간대로 환산하고 서버가 변조된 값은 거절한다", async () => {
  let book = storedSchema.parse({ version: 1, expenses: [] });
  const repo = createBookRepository({
    read: async () => structuredClone(book),
    transact: fn => fn(structuredClone(book), async value => { book = storedSchema.parse(value); }),
  });
  const row = toSeoulExpense({
    ...newExpense("2026-03-07"), title: "예약", paymentKind: "cash", paymentMethod: "현금", paidAmount: "1200",
    paymentTimeZone: "America/New_York", time: "08:30",
    useDate: "2026-03-08", useDateFollowsPayment: false, useTimeFollowsPayment: true,
  });
  await repo.save(row, "ticket", null);
  assert.equal(book.expenses[0].time, "22:30");
  assert.equal(book.expenses[0].useTime, "21:30");
  await assert.rejects(repo.save({ ...row, time: "11:00" }, "ticket", 1), { status: 400 });
  await assert.rejects(repo.save({ ...row, useLocal: undefined }, "ticket", 1), { status: 400 });
  assert.equal(book.expenses[0].revision, 1);
});

test("기간형은 날짜만 쓰고 다음 달 반복 초안에는 이전 현지 시각이 남지 않는다", () => {
  const legacy = { ...newExpense("2026-12-31"), useKind: "period" as const, useDate: date, useEnd: "2026-12-31" };
  assert.equal(toSeoulExpense(toLocalDraft(legacy)).useDate, date);
  const row = toSeoulExpense({ ...toLocalDraft(trip("23:00")), useKind: "period", useEnd: "2026-12-31", monthlyRecurring: true });
  assert.equal(row.useDate, date);
  assert.equal(row.useTime, null);
  assert.equal(row.useLocal, undefined);
  const draft = recurringDraft({ ...trip("23:00"), ...row }, "2027-01");
  assert.equal(draft.time, null);
  assert.equal(draft.paymentLocal, undefined);
  assert.equal(draft.useLocal, undefined);
});
