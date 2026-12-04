import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { newAsset } from "./asset";
import { createBookRepository, storedSchema } from "./expense-repository";
import { mobileAsset, mobileDay, mobileDraftSchema, mobileMonth, mobileRecord, saveMobileDraft } from "./mobile-book";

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
