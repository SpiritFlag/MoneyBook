import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { newAsset } from "./asset";
import { currencyOptions } from "./currency";
import { newExpense, receiptSummary, toMinor } from "./expense";
import { createBookRepository, storedSchema } from "./expense-repository";
import { exampleLoan } from "./loan-sample";
import { mobileAsset, mobileCard, mobileDay, mobileDraftSchema, mobileLoanPayments, mobileMonth, mobileOperationDefaults, mobileRecord, mobileSearch, mobileSection, saveMobileDraft, trashMobileRecord } from "./mobile-book";
import { newOperation } from "./operations";

const bank = {
  ...newAsset("2026-12-01"), id: "bank", kind: "account", name: "생활비 통장",
  openingBalance: "30000", revision: 1, createdAt: "2026-12-01", updatedAt: "2026-12-01",
};

function setup(extraAssets: (typeof bank)[] = []) {
  let book = storedSchema.parse({ version: 1, expenses: [], assets: [bank, ...extraAssets] });
  const repository = createBookRepository({
    async read() { return structuredClone(book); },
    transact(operation) {
      return operation(structuredClone(book), async value => { book = storedSchema.parse(value); });
    },
  });
  const save = (draft: Record<string, unknown>) => saveMobileDraft(book, repository, mobileDraftSchema.parse(draft));
  return { save, repository, book: () => book };
}

test("현지 지출의 모바일 동기화·캐시·재전송에서 원본과 한국 원장 날짜를 보존한다", async () => {
  const data = setup();
  const draft = {
    id: randomUUID(), title: "셈포르나", amount: "4500", category: "food",
    date: "2026-12-04", time: "23:45", paymentId: "asset:bank",
    expenseDetails: { paymentTimeZone: "Asia/Kuching", useTimeFollowsPayment: true },
  };
  assert.equal((await data.save(draft)).date, "2026-12-04");
  await data.save(draft);
  const book = data.book();
  assert.equal(book.expenses.length, 1);
  assert.equal(book.expenses[0].time, "00:45");
  assert.equal(book.expenses[0].paymentDate, "2026-12-05");
  const day = mobileDay(book, draft.date, undefined, true);
  assert.equal(day.expenseTimeZones, true);
  assert.match(day.rows[0].subtitle, /사바.*23:45.*한국 2026-12-05 00:45/);
  assert.equal(day.total.text, "4,500원");
  assert.equal(mobileAsset(book, bank.id, draft.date).asset.minor, 30000);
  assert.equal(mobileAsset(book, bank.id, "2026-12-05").asset.minor, 25500);
  assert.match(mobileMonth(book, "2026-12").rows[0].subtitle, /23:45.*00:45/);
  const record = day.offlineRecords![0].record;
  assert.ok(record.draft && "expenseDetails" in record.draft);
  assert.equal(record.draft.date, draft.date);
  assert.equal(record.draft.time, draft.time);
  assert.equal(record.draft.expenseDetails.useTimeZone, "Asia/Kuching");
  assert.equal(record.draft.expenseDetails.useTime, "23:45");
  await assert.rejects(data.save({ ...draft, revision: 1, expenseDetails: undefined }), { status: 409 });
  const edited = { ...record.draft, time: "04:00" };
  assert.equal((await data.save(edited)).date, "2026-12-04");
  await data.save(edited);
  assert.equal(data.book().expenses[0].revision, 2);
  assert.equal(data.book().expenses[0].useTime, "05:00");
  assert.equal(data.book().expenses[0].useLocal?.time, "04:00");
});

test("모바일에서 타임존을 따로 둔 이용일과 서머타임 공백을 구분한다", async () => {
  const data = setup();
  const draft = {
    id: randomUUID(), title: "예약", amount: "1000", category: "hobby",
    date: "2026-12-04", time: "04:15", paymentId: "asset:bank",
    expenseDetails: {
      paymentTimeZone: "Asia/Seoul", useTimeZone: "Asia/Kuching", useDate: "2026-12-10",
      useDateFollowsPayment: false, useTime: "04:15", useTimeFollowsPayment: false,
    },
  };
  assert.equal((await data.save(draft)).date, "2026-12-03");
  assert.equal(data.book().expenses[0].useTime, "05:15");
  assert.equal(mobileDay(data.book(), "2026-12-10").total.text, "1,000원");
  await assert.rejects(data.save({
    ...draft, id: randomUUID(), date: "2026-03-08", time: "02:30",
    expenseDetails: { paymentTimeZone: "America/New_York" },
  }), { status: 400 });
  assert.equal(data.book().expenses.length, 1);
});

test("mobile expense keeps the calendar date for assets, uses the 05:00 book date, and retries a creation once", async () => {
  const data = setup();
  const draft = {
    id: randomUUID(), title: "새벽 편의점", amount: "4500", category: "food",
    date: "2026-12-04", time: "01:30", paymentId: "asset:bank",
  };
  assert.deepEqual(await data.save(draft), { id: draft.id, kind: "expense", date: "2026-12-03" });
  await data.save(draft);
  assert.equal(data.book().expenses.length, 1);
  const day = mobileDay(data.book(), "2026-12-03", new Date("2026-12-03T16:35:00Z"));
  assert.equal(day.assetDate, "2026-12-04");
  assert.equal(day.total.text, "4,500원");
  assert.equal(day.rows[0].id, draft.id);
  assert.equal(mobileAsset(data.book(), bank.id, "2026-12-03").asset.minor, 30_000);
  const ledger = mobileAsset(data.book(), bank.id, "2026-12-04");
  assert.equal(ledger.asset.minor, 25_500);
  assert.equal(ledger.rows[0].after, "25,500원");
  assert.equal(mobileMonth(data.book(), "2026-12").total.text, "4,500원");
});

test("editing a web-created receipt from mobile preserves the itemization and rejects stale revisions", async () => {
  const data = setup();
  const id = randomUUID();
  const creation = {
    id, title: "결제", category: "food", amount: "4500", date: "2026-12-04", paymentId: "asset:bank",
  };
  await data.save(creation);
  const original = data.book().expenses[0];
  const items = [{ id: "item", name: "김밥", unitPrice: "4500", quantity: 1, discounts: [] }];
  await data.repository.save({ ...original, items }, id, 1);
  const edit = { ...creation, revision: 2, memo: "앱에서 메모 추가" };
  await data.save(edit);
  await data.save(edit);
  assert.deepEqual(data.book().expenses[0].items, items);
  assert.equal(data.book().expenses[0].memo, "앱에서 메모 추가");
  assert.equal(data.book().expenses[0].revision, 3);
  assert.ok(mobileRecord(data.book(), id, "expense").record.details.some(detail => detail.label === "김밥"));
  await assert.rejects(data.save({ ...creation, revision: 2 }), { status: 409 });
});

test("mobile income and transfer post the correct balances through the shared repository", async () => {
  const data = setup([{ ...bank, id: "savings", name: "저축 통장", openingBalance: "1000" }]);
  const date = "2026-12-04";
  await data.save({
    id: randomUUID(), title: "입금", amount: "12000", date, paymentId: "asset:bank",
    kind: "income", category: "other",
  });
  const transfer = {
    id: randomUUID(), title: "저축", amount: "3000", date, paymentId: "asset:bank",
    kind: "transfer", toAssetId: "savings",
  };
  await data.save(transfer);
  await data.save(transfer);
  const edit = { ...transfer, title: "수정한 저축", amount: "4000", revision: 1 };
  await data.save(edit);
  await data.save(edit);
  assert.equal(data.book().operations.length, 2);
  assert.equal(data.book().operations[1].revision, 2);
  assert.equal(mobileDay(data.book(), date).total.text, "0원");
  assert.equal(mobileAsset(data.book(), "bank", date).asset.minor, 38_000);
  assert.equal(mobileAsset(data.book(), "savings", date).asset.minor, 5_000);
});

test("native receipt keeps item order, mixed categories, discounts and explicit usage fields across a replay", async () => {
  const data = setup();
  const draft = {
    id: randomUUID(), title: "한 번에 산 물건들", amount: "4500", category: "mixed",
    date: "2026-12-04", time: "07:15", paymentId: "asset:bank",
    receipt: {
      currency: "KRW", total: null,
      items: [
        { id: "food", name: "김밥", category: "food", unitPrice: "1000", quantity: 2,
          discounts: [{ id: "coupon", name: "쿠폰", amount: "500" }] },
        { id: "hobby", name: "책", category: "hobby", unitPrice: "2000", quantity: 1, discounts: [] },
      ],
      adjustments: [{ id: "delivery", name: "배송비", kind: "surcharge", amount: "1000" }],
    },
    expenseDetails: {
      useDate: "2026-12-05", useDateFollowsPayment: false, useTime: "10:00", useTimeFollowsPayment: false,
      shared: true, ownAmount: "3000",
    },
  };
  await data.save(draft);
  await data.save(draft);
  const record = data.book().expenses[0];
  assert.equal(data.book().expenses.length, 1);
  assert.deepEqual(record.items, draft.receipt.items);
  assert.deepEqual(record.adjustments, draft.receipt.adjustments);
  assert.equal(record.useDate, "2026-12-05");
  assert.equal(record.useTime, "10:00");
  assert.equal(record.ownAmount, "3000");
  const detail = mobileRecord(data.book(), draft.id, "expense").record;
  assert.ok(detail.draft && "receipt" in detail.draft);
  assert.deepEqual(detail.draft.receipt, draft.receipt);
  assert.deepEqual(detail.details.filter(entry => ["김밥 × 2", "책", "김밥 · 쿠폰", "배송비"].includes(entry.label)), [
    { label: "김밥 × 2", value: "2,000원" }, { label: "김밥 · 쿠폰", value: "−500원" },
    { label: "책", value: "2,000원" }, { label: "배송비", value: "+1,000원" },
  ]);
  const day = mobileDay(data.book(), "2026-12-04", new Date("2026-12-04T07:00:00Z"), true);
  assert.deepEqual(day.offlineRecords?.find(entry => entry.id === draft.id)?.record, detail);
  assert.ok(day.categories.some(category => category.id === "mixed"));
  assert.equal(day.orderReferences?.[0]?.id, draft.id);

  await data.save({
    ...draft, revision: 1, category: "food",
    receipt: { currency: "KRW", total: null, items: [], adjustments: [] },
  });
  assert.deepEqual(data.book().expenses[0].items, []);
  assert.deepEqual(data.book().expenses[0].adjustments, []);
});

test("native retries recognize canonical fixed-rate values without incrementing the revision twice", async () => {
  const data = setup([{
    ...bank, id: "coins", kind: "stored", name: "게임 지갑", currency: "뱃지", openingBalance: "500",
  }]);
  await data.repository.saveGameCurrency({ code: "뱃지", fixedRate: "2.5" }, null);
  const base = {
    id: randomUUID(), title: "재화로 결제", amount: "4", category: "game",
    date: "2026-12-04", paymentId: "asset:coins",
  };
  await data.save(base);
  const edit = { ...base, revision: 1, amount: "8", expenseDetails: { krwAmount: null } };
  await data.save(edit);
  await data.save(edit);
  assert.equal(data.book().expenses[0].revision, 2);
  assert.equal(data.book().expenses[0].krwAmount, "20");
  await assert.rejects(data.save({ ...edit, amount: "9" }), { status: 409 });
});

test("native advanced operations round-trip full fields through the standard ledger and forbid statement authoring", async () => {
  const data = setup();
  const date = "2026-12-04";
  const id = randomUUID();
  const operation = {
    ...mobileOperationDefaults("income", date).operation,
    title: "정오에 받은 입금", amount: "4200", assetId: "bank", time: "12:00:30",
  };
  const draft = { id, kind: "operation", operation };
  await data.save(draft);
  await data.save(draft);
  const detail = mobileRecord(data.book(), id, "operation").record;
  assert.ok("operation" in detail);
  assert.deepEqual(detail.operation, data.book().operations[0]);
  const edit = { ...draft, revision: 1, operation: { ...operation, memo: "오프라인 수정" } };
  await data.save(edit);
  await data.save(edit);
  assert.equal(data.book().operations[0].revision, 2);
  assert.equal(data.book().operations[0].memo, "오프라인 수정");
  await assert.rejects(data.save({ ...edit, operation: { ...operation, memo: "다른 내용" } }), { status: 409 });
  await assert.rejects(data.save({
    id: randomUUID(), kind: "operation", operation: newOperation("statement", date),
  }), { status: 403 });
});

test("retrying a native trash move accepts the retained original revision without moving a restored record", async () => {
  const data = setup();
  const key = { id: randomUUID(), kind: "expense" as const, revision: 1 };
  await data.save({
    id: key.id, title: "오프라인에서 옮긴 거래", amount: "400", category: "food",
    date: "2026-12-04", paymentId: "asset:bank",
  });
  const staleSnapshot = data.book();
  const reread = async () => data.book();
  const move = (book = data.book()) => trashMobileRecord(book, data.repository, key, reread);
  await move();
  assert.deepEqual(await move(), { id: key.id, kind: "expense" });
  assert.deepEqual(await move(staleSnapshot), { id: key.id, kind: "expense" });
  assert.equal(data.book().trash?.length, 1);

  await data.repository.restoreTrash(data.book().trash![0].id);
  await assert.rejects(move(), { status: 409 });
  assert.equal(data.book().expenses[0].revision, 2);
});

test("native statement payments preserve verification and line selections and retry without another debit", async () => {
  const data = setup();
  const date = "2026-12-04";
  const cardId = randomUUID();
  const expenseId = randomUUID();
  const statementId = randomUUID();
  await data.repository.saveCard({ name: "테스트 카드", issuer: "테스트 카드사" }, cardId);
  await data.save({
    id: expenseId, title: "결제 승인", category: "food", amount: "2000", date,
    paymentId: "card:" + cardId,
  });
  const statement = {
    ...newOperation("statement", date), card: "테스트 카드", amount: "1800", selected: [expenseId],
    verified: true, billingDiscounts: [{ rowId: expenseId, amount: "200" }], memo: "웹에서 검산",
  };
  await data.repository.saveOperation(statement, statementId, null);
  const draft = {
    id: statementId, kind: "statement-payment", revision: 1,
    payment: { assetId: "bank", date, time: "14:03", amount: "1800" },
  };
  assert.deepEqual(await data.save(draft), { id: statementId, kind: "operation", date });
  await data.save(draft);
  const saved = data.book().operations[0];
  assert.equal(saved.revision, 2);
  assert.equal(saved.memo, "웹에서 검산");
  assert.equal(saved.verified, true);
  assert.deepEqual(saved.selected, [expenseId]);
  assert.deepEqual(saved.billingDiscounts, statement.billingDiscounts);
  assert.equal(mobileAsset(data.book(), "bank", date).asset.minor, 28_200);
  const filtered = mobileAsset(data.book(), "bank", date, "2026-12", "statement");
  assert.deepEqual(filtered.rows.map(row => row.id), [statementId]);
  assert.deepEqual(mobileAsset(data.book(), "bank", date, "2026-12", "transfer").rows, []);
  const info = mobileRecord(data.book(), statementId, "operation").record;
  assert.ok("statement" in info && info.statement);
  assert.equal(info.statement.expectedAmount, 1800);
  assert.deepEqual(info.statement.payment, draft.payment);
  await assert.rejects(data.save({ ...draft, payment: null }), { status: 409 });
});


test("unlinked cash accepts foreign currency and keeps the matching payment choice across edits", async () => {
  const data = setup();
  const draft = {
    id: randomUUID(), title: "여행 중 쓴 현금", amount: "3.25", category: "food",
    date: "2026-12-04", paymentId: "cash", currency: "USD",
  };
  await data.save(draft);
  const record = mobileRecord(data.book(), draft.id, "expense").record;
  assert.equal(data.book().expenses[0].currency, "USD");
  assert.equal(record.draft?.paymentId, "cash");
  const edit = { ...draft, revision: 1, currency: "JPY", amount: "430", expenseDetails: { krwAmount: "4000" } };
  await data.save(edit);
  await data.save(edit);
  assert.equal(data.book().expenses[0].currency, "JPY");
  assert.equal(data.book().expenses[0].assetId, null);
  assert.equal(data.book().expenses[0].revision, 2);
});

test("native asset and card mutations confirm lost replies only for the matching change", async () => {
  const data = setup();
  const assetId = randomUUID();
  const cardId = randomUUID();
  const asset = { ...newAsset("2026-12-04"), name: "여행 통장" };
  const card = { name: "여행 체크카드", issuer: "은행", kind: "debit", assetId };
  const assetCreation = { kind: "asset", id: assetId, asset };
  const cardCreation = { kind: "card", id: cardId, card };

  assert.equal((await data.save(assetCreation)).id, assetId);
  assert.equal((await data.save(cardCreation)).id, cardId);
  for (const draft of [
    { ...assetCreation, revision: 1, asset: { ...asset, name: "항공 여행 계좌" } },
    { ...cardCreation, revision: 1, card: { ...card, name: "항공 여행 체크카드" } },
  ]) {
    await data.save(draft);
    await data.save(draft);
  }
  assert.equal(data.book().assets.find(a => a.id === assetId)?.revision, 2);
  assert.equal(data.book().cards.find(c => c.id === cardId)?.revision, 2);
  await assert.rejects(data.save({ ...cardCreation, revision: 1 }), { status: 409 });
  await assert.rejects(data.save({ ...assetCreation, revision: 1 }), { status: 409 });

  const order = { kind: "asset-order", id: "asset-order", ids: [assetId, "bank"], expectedIds: ["bank", assetId] };
  assert.equal((await data.save(order)).id, order.id);
  await data.save(order);
  const current = data.book().assets.find(a => a.id === assetId)!;
  const hide = { kind: "asset-visibility", id: assetId, revision: current.revision, hidden: true };
  await data.save(hide);
  await data.save(hide);
  assert.equal(data.book().assets.find(a => a.id === assetId)?.revision, current.revision + 1);
  assert.equal(data.book().assets.find(a => a.id === assetId)?.hidden, true);
});

test("a native template preserves the source receipt and replays after a subsequent source edit", async () => {
  const data = setup();
  const sourceId = randomUUID();
  const date = "2026-12-04";
  const original = {
    id: sourceId, title: "정기 배송비", amount: "6000", category: "food", date, paymentId: "asset:bank",
    receipt: { currency: "KRW", total: "6000",
      items: [{ id: "food", name: "두부", unitPrice: "8000", quantity: 1,
        discounts: [{ id: "coupon", name: "쿠폰", amount: "2000" }] }], adjustments: [] },
    expenseDetails: { useDate: date, useDateFollowsPayment: false, useTimeFollowsPayment: false },
  };
  await data.save(original);
  const copy = { kind: "template-copy", id: randomUUID(), sourceId, sourceRevision: 1, title: "주문 목록", date };
  assert.deepEqual(await data.save(copy), { id: copy.id, kind: "operation", date });
  await data.save({ ...original, revision: 1, memo: "원거래만 수정" });
  await data.save(copy);
  await assert.rejects(data.save({ ...copy, id: randomUUID() }), { status: 409 });
  await assert.rejects(data.save({ ...copy, title: "다른 목록" }), { status: 409 });
  assert.equal(data.book().operations.length, 1);
  const template = data.book().operations[0].template;
  assert.ok(template);
  assert.deepEqual(template.items, original.receipt.items);
  assert.equal(template.receiptTotal, "6000");
  assert.equal(template.useDateFollowsPayment, false);
  assert.equal(template.useTimeFollowsPayment, false);
  assert.equal(template.memo, "");
});

test("native recurring end and trash restore retain their exact identities on retry", async () => {
  const data = setup();
  const id = randomUUID();
  const date = "2026-12-04";
  const key = { id, kind: "expense" as const, revision: 1 };
  await data.save({
    id, title: "구독 요금", amount: "3000", category: "food", date, paymentId: "asset:bank",
    expenseDetails: { useKind: "period", useDate: date, useEnd: "2026-12-31", monthlyRecurring: true },
  });
  const end = { kind: "recurring-end", id: "end-local", seriesId: id, month: "2027-01" };
  assert.equal((await data.save(end)).id, end.id);
  await data.save(end);
  assert.equal(data.book().recurringEnds?.length, 1);
  const december = mobileSection(data.book(), "recurring", "2026-12");
  assert.equal("seriesId" in december.rows[0] && december.rows[0].seriesId, id);
  assert.equal(mobileSection(data.book(), "recurring", end.month).rows.length, 0);

  await trashMobileRecord(data.book(), data.repository, key, async () => data.book());
  const entry = data.book().trash![0];
  const restore = { kind: "restore", id: entry.id, expected: [key] };
  await assert.rejects(data.save({ ...restore, expected: [{ ...key, revision: 2 }] }), { status: 409 });
  assert.equal((await data.save(restore)).id, entry.id);
  await data.save(restore);
  assert.equal(data.book().expenses[0].revision, 2);
});


test("cached month projection makes an editable recurring draft with complete independent receipt and one recorded occurrence", async () => {
  const data = setup();
  const id = randomUUID();
  const item = { id: "receipt-item", name: "클라우드 보관함", unitPrice: "4000", quantity: 1,
    discounts: [{ id: "receipt-discount", name: "구독 할인", amount: "1000" }] };
  await data.save({
    id, title: "구독 요금", amount: "3000", category: "food", date: "2026-12-31", time: "11:20",
    paymentId: "asset:bank", receipt: { currency: "KRW", total: "3000", items: [item], adjustments: [] },
    expenseDetails: { useKind: "period", useDate: "2026-12-01", useDateFollowsPayment: false,
      useEnd: "2026-12-31", monthlyRecurring: true },
  });
  const projection = mobileSection(data.book(), "recurring", "2027-01");
  assert.ok("series" in projection && projection.series);
  const draft = projection.series[0].draft;
  assert.ok(draft);
  assert.equal(draft.kind, "expense");
  assert.equal(draft.revision, undefined);
  assert.deepEqual("draft" in projection.rows[0] && projection.rows[0].draft, draft);
  assert.equal(draft.date, "2027-01-31");
  assert.equal(draft.time, null);
  assert.equal(draft.expenseDetails.useDate, "2027-01-01");
  assert.equal(draft.expenseDetails.useEnd, "2027-01-31");
  assert.equal(draft.expenseDetails.recurringSeriesId, id);
  assert.equal(draft.expenseDetails.recurringSourceId, id);
  assert.equal(draft.receipt.total, "3000");
  assert.equal(draft.receipt.items[0].name, item.name);
  assert.equal(draft.receipt.items[0].discounts[0].amount, "1000");
  assert.notEqual(draft.receipt.items[0].id, item.id);
  assert.notEqual(draft.receipt.items[0].discounts[0].id, item.discounts[0].id);

  await data.save({ ...draft, memo: "새 구매를 확인하고 저장" });
  await data.save({ ...draft, memo: "새 구매를 확인하고 저장" });
  await assert.rejects(data.save({ ...draft, id: randomUUID() }), { status: 409 });
  const updated = mobileSection(data.book(), "recurring", "2027-01");
  assert.ok("series" in updated && updated.series);
  assert.equal(updated.series[0].draft, null);
  assert.equal(data.book().expenses.length, 2);
  assert.equal(data.book().expenses.find(e => e.id === draft.id)?.recurringSourceId, id);
});


test("native loan payment uses the monthly schedule keys and charges the account only once on retry", async () => {
  const data = setup();
  await data.repository.importLoans([exampleLoan]);
  const month = mobileLoanPayments(data.book(), "2026-10");
  assert.equal(month.rows.length, 1);
  const due = month.rows[0];
  const payment = {
    loanId: due.loan.id, scheduleKey: due.key, scheduleBasis: due.basis,
    date: "2026-12-04", time: "01:00", assetId: "bank", memo: "",
    principal: due.schedule.principal, interest: due.schedule.interest, fee: 0,
  };
  const draft = { id: randomUUID(), kind: "loan-payment", payment };
  assert.deepEqual(await data.save(draft), { id: draft.id, kind: "expense", date: "2026-12-03" });
  await data.save(draft);
  const edit = { ...draft, revision: 1, payment: { ...payment, memo: "새벽 출금 확인", fee: 300 } };
  await data.save(edit);
  await data.save(edit);
  assert.equal(data.book().expenses.length, 1);
  assert.equal(data.book().expenses[0].revision, 2);
  const updated = mobileLoanPayments(data.book(), "2026-10").rows[0];
  assert.equal(updated.existing?.revision, 2);
  assert.equal(updated.payment?.date, "2026-12-04");
  assert.equal(updated.payment?.fee, 300);
  const loan = mobileRecord(data.book(), exampleLoan.id, "loan").record;
  assert.ok("loanSchedule" in loan && loan.loanSchedule);
  assert.equal(loan.loanSchedule.find(row => row.key === due.key)?.recordedExpense?.id, draft.id);
  assert.equal(mobileAsset(data.book(), bank.id, "2026-12-04").asset.minor,
    30_000 - payment.principal - payment.interest - 300);
});


test("native asset month and transfer filters leave all underlying transactions in as-of balances", async () => {
  const data = setup([{ ...bank, id: "savings", name: "저축 통장" }]);
  const source = { title: "일반 지출", amount: "1000", category: "food", paymentId: "asset:bank" };
  const normal = { ...source, id: randomUUID(), date: "2026-12-02" };
  const transfer = { kind: "transfer", id: randomUUID(), title: "저축", amount: "2000",
    paymentId: "asset:bank", toAssetId: "savings", date: "2026-12-03" };
  const future = { ...source, id: randomUUID(), date: "2027-01-31" };
  for (const draft of [normal, transfer, future]) await data.save(draft);

  const now = "2026-12-04";
  const legacy = mobileAsset(data.book(), "bank", now);
  assert.deepEqual(legacy.rows.map(row => row.id), [transfer.id, normal.id]);
  const december = mobileAsset(data.book(), "bank", now, "2026-12", "transfer");
  assert.deepEqual(december.rows.map(row => row.id), [transfer.id]);
  assert.equal(december.rows[0].before, "29,000원");
  assert.equal(december.rows[0].after, "27,000원");
  assert.equal(december.asset.minor, 27_000);
  assert.deepEqual(december.position, { net: -3000, netText: "-3,000원", won: 27_000, wonText: "27,000원", effective: true });
  assert.deepEqual(december.opening, { date: "2026-12-01", minor: 30_000, text: "30,000원" });

  const january = mobileAsset(data.book(), "bank", now, "2027-01");
  assert.deepEqual(january.rows.map(row => row.id), [future.id]);
  assert.equal(january.rows[0].future, true);
  assert.equal(january.asset.minor, 27_000);
  assert.equal(mobileAsset(data.book(), "bank", now, "all").rows.length, 3);
  assert.throws(() => mobileAsset(data.book(), "bank", now, "2027-13"), { status: 400 });
  assert.throws(() => mobileAsset(data.book(), "bank", now, null, "expense"), { status: 400 });
});


test("native credit card returns only matching approvals in range and retains all of that card's statements", async () => {
  const data = setup();
  const id = randomUUID();
  const otherId = randomUUID();
  await data.repository.saveCard({ name: "여행 신용카드", issuer: "은행" }, id);
  await data.repository.saveCard({ name: "다른 신용카드", issuer: "은행" }, otherId);
  const approval = {
    id: randomUUID(), title: "할인 전 승인 금액", amount: "6000", category: "food", paymentId: "card:" + id,
    date: "2026-12-04", time: "02:40", expenseDetails: { shared: true, ownAmount: "2000" },
  };
  await data.save(approval);
  const older = { ...approval, id: randomUUID(), date: "2026-11-30" };
  await data.save(older);
  await data.save({ ...approval, id: randomUUID(), paymentId: "card:" + otherId });
  const statementId = randomUUID();
  await data.repository.saveOperation({
    ...newOperation("statement", "2026-12-31"), start: approval.date, end: approval.date, amount: "6000", card: "여행 신용카드",
    selected: [approval.id], deferred: [older.id], verified: true,
  }, statementId, null);
  const results = mobileCard(data.book(), id, "2026-12-04", "2026-12-04");
  assert.deepEqual(results.rows.map(row => row.id), [approval.id, statementId]);
  assert.equal(results.rows[0].kind, "expense");
  assert.equal(results.rows[0].date, "2026-12-04");
  assert.equal(results.rows[0].amount, "6,000원");
  assert.match(results.rows[0].subtitle, /명세서 검산 완료/);
  assert.equal(results.statements[0].kind, "operation");
  assert.throws(() => mobileCard(data.book(), id, "2026-12-05", "2026-12-04"), { status: 400 });
});

test("native search uses the same collection filters as the web", async () => {
  const data = setup();
  const expenseId = randomUUID();
  const incomeId = randomUUID();
  const common = { title: "거래 원본", amount: "5000", date: "2026-12-04", paymentId: "asset:bank" };
  await data.save({ ...common, id: expenseId, category: "food" });
  await data.save({ ...common, id: incomeId, kind: "income", category: "other" });
  assert.deepEqual(mobileSearch(data.book(), "거래", "", "", "expenses").rows.map(row => row.id), [expenseId]);
  assert.deepEqual(mobileSearch(data.book(), "거래", "", "", "operations").rows.map(row => row.id), [incomeId]);
  assert.equal(mobileSearch(data.book(), "거래", "", "").rows.length, 2);
  assert.equal(mobileSearch(data.book(), "거래", "", "", "all").rows.length, 2);
});

test("모바일 통화 목록에 홍콩 달러를 소수 둘째 자리까지 지원하는 외화로 제공한다", () => {
  const day = mobileDay(setup().book(), "2026-12-05", new Date("2026-12-05T03:00:00Z"));
  assert.deepEqual(day.currencies.find(currency => currency.id === "HKD"), {
    id: "HKD", name: "홍콩 달러 · HKD", unit: "HKD", digits: 2, fixedRate: null,
  });
});

test("말레이시아 링깃을 웹과 모바일 통화 목록에 제공하고 소수 둘째 자리까지 저장한다", async () => {
  const data = setup();
  const date = "2026-12-04";
  const name = "말레이시아 링깃 · MYR";
  assert.deepEqual(currencyOptions().MYR, { label: name, unit: "MYR", digits: 2 });

  await data.repository.saveAsset({
    ...newAsset(date), name: "링깃 현금", kind: "cash", currency: "MYR", openingBalance: "100.42",
  }, "ringgit", null);
  const input = {
    ...newExpense(date), title: "식사", paymentKind: "cash" as const, paymentMethod: "링깃 현금",
    assetId: "ringgit", currency: "MYR", paidAmount: "27.25", receiptCurrency: "MYR",
    items: [{ id: "meal", name: "식사", unitPrice: "27.25", quantity: 1, discounts: [] }],
  };
  await data.repository.save(input, "meal-expense", null);

  const book = data.book();
  const day = mobileDay(book, date, new Date("2026-12-04T03:00:00Z"));
  assert.deepEqual(day.currencies.find(currency => currency.id === "MYR"), {
    id: "MYR", name, unit: "MYR", digits: 2, fixedRate: null,
  });
  assert.equal(receiptSummary(book.expenses[0]).sum, 2725);
  assert.equal(day.rows[0].amount, "27.25 MYR");
  assert.equal(mobileAsset(book, "ringgit", date).asset.balance, "73.17 MYR");
  assert.equal(toMinor("27.251", "MYR"), null);
});

test("이전에 등록한 MYR 재화는 읽고 수정할 수 있지만 새 재화로 등록하지 않는다", async () => {
  let book = storedSchema.parse({
    version: 1, expenses: [], gameCurrencies: [{ code: "MYR", name: "기존 재화", fixedRate: "1", revision: 1 }],
  });
  const repo = createBookRepository({
    async read() { return structuredClone(book); },
    transact(operation) {
      return operation(structuredClone(book), async value => { book = storedSchema.parse(value); });
    },
  });
  assert.equal((await repo.listGameCurrencies())[0].name, "기존 재화");
  const updated = await repo.saveGameCurrency({ code: "MYR", name: "수정한 재화", fixedRate: "1" }, 1);
  assert.equal(updated[0].name, "수정한 재화");
  assert.equal(updated[0].revision, 2);
  await assert.rejects(setup().repository.saveGameCurrency({ code: "MYR", fixedRate: "1" }, null), { status: 400 });
});
