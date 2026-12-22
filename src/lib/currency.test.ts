import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { currencyOptions } from "./currency";
import { formatMoney, newExpense, receiptSummary, toMinor } from "./expense";
import { createBookRepository, storedSchema, type Book } from "./expense-repository";
import { newOperation, statementRows } from "./operations";

function fixture(gameCurrencies: Book["gameCurrencies"] = []) {
  let book = storedSchema.parse({ version: 1, expenses: [], gameCurrencies });
  const repo = createBookRepository({
    read: async () => structuredClone(book),
    transact: async fn => fn(structuredClone(book), async next => { book = storedSchema.parse(next); }),
  });
  return { repo, read: () => book };
}

test("홍콩 달러 승인액과 영수증은 센트 단위로 보존하고 카드 명세서에는 확정 원화액을 쓴다", async () => {
  const { repo, read } = fixture();
  const date = "2026-12-05";
  assert.deepEqual(currencyOptions().HKD, { label: "홍콩 달러 · HKD", unit: "HKD", digits: 2 });
  assert.equal(toMinor("12.345", "HKD"), null);
  await repo.saveCard({ name: "해외 결제 카드", issuer: "" }, randomUUID());
  const purchase = {
    ...newExpense(date), title: "음료", paymentMethod: "해외 결제 카드", currency: "HKD", paidAmount: "12.05",
    receiptCurrency: "HKD", items: [{ id: "drink", name: "음료", unitPrice: "12.05", quantity: 1, discounts: [] }],
  };
  const bill = { ...newOperation("statement", date), card: purchase.paymentMethod };
  await repo.save(purchase, "purchase", null);
  const [saved] = read().expenses;
  assert.equal(formatMoney(saved.paidAmount, saved.currency), "12.05 HKD");
  assert.equal(receiptSummary(saved).sum, 1205);
  assert.equal(receiptSummary(saved).status, "matched");
  assert.equal(statementRows(bill, read())[0].amount, null);
  await repo.save({ ...purchase, krwAmount: "2100" }, saved.id, saved.revision);
  assert.equal(statementRows(bill, read())[0].amount, 2100);
  assert.equal(read().expenses[0].paidAmount, "12.05");
});

test("기존 HKD 재화 정의만 수정할 수 있고 신규 재화에는 HKD 코드를 허용하지 않는다", async () => {
  const existing = fixture([{ code: "HKD", name: "기존 재화", fixedRate: "1", revision: 1 }]);
  const [updated] = await existing.repo.saveGameCurrency({ code: "HKD", name: "기존 재화", fixedRate: "2" }, 1);
  assert.equal(updated.fixedRate, "2");
  await assert.rejects(fixture().repo.saveGameCurrency({ code: "HKD", fixedRate: "1" }, null), { status: 400 });
});
