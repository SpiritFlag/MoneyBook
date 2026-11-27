import assert from "node:assert/strict";
import test from "node:test";
import { newAsset, type Asset } from "./asset";
import type { Card } from "./card";
import { newExpense, type ExpenseInput } from "./expense";
import { newOperation, newRow } from "./operations";
import { availableForEntry, expenseWithAvailableAssets, operationWithAvailableAssets } from "./entry-assets";

const day = "2026-11-28";
function asset(id: string, hidden?: boolean): Asset {
  return { ...newAsset(day), id, name: id, createdAt: day, updatedAt: day, revision: 1, ...(hidden !== undefined && { hidden }) };
}
const assets = [asset("closed", true), asset("current"), asset("cash", false)];
const card: Card = { id: "card", name: "체크", issuer: "", kind: "debit", assetId: "closed", createdAt: day, revision: 1 };

test("새 지출과 복사한 초안은 숨김 계좌·체크카드를 선택하지 않고, 실제 지출 수정은 기존 연결을 보존한다", () => {
  const debit: ExpenseInput = { ...newExpense(day), paymentKind: "debit", paymentMethod: card.name, debitCardId: card.id, assetId: null };
  assert.deepEqual(assets.filter(a => availableForEntry(a)).map(a => a.id), ["current", "cash"]);
  assert.deepEqual(assets.filter(a => availableForEntry(a, "closed")).map(a => a.id), ["closed", "current", "cash"]);
  const fresh = expenseWithAvailableAssets(debit, assets, [card]);
  assert.equal(fresh.debitCardId, null);
  assert.equal(fresh.paymentMethod, "");
  assert.equal(expenseWithAvailableAssets(debit, assets, [card], debit), debit);

  const topup: ExpenseInput = { ...newExpense(day), assetId: "current", topup: { fromId: "closed", amount: "1000", received: "1000", date: day, time: null, sameTime: true, rate: "" } };
  assert.equal(expenseWithAvailableAssets(topup, assets, []).topup?.fromId, "");
  assert.equal(expenseWithAvailableAssets(topup, assets, []).topup?.received, "1000");
  assert.equal(expenseWithAvailableAssets(topup, assets, [], topup), topup);
});

test("숨김 자산은 수입과 이체의 새 선택에서 빠지고, 저장된 이체는 같은 단계·같은 방향의 연결만 유지한다", () => {
  const income = { ...newOperation("income", day), assetId: "closed" };
  assert.equal(operationWithAvailableAssets(income, assets).assetId, "");
  assert.equal(operationWithAvailableAssets(income, assets, income).assetId, "closed");
  const oldRow = { ...newRow(day, "old"), fromId: "closed", toId: "cash" };
  const saved = { ...newOperation("transfer", day), rows: [oldRow] };
  const draft = { ...saved, rows: [{ ...newRow(day, "new"), fromId: "cash", toId: "closed", rate: "20" }, oldRow] };
  const projected = operationWithAvailableAssets(draft, assets, saved);
  assert.equal(projected.rows[0].toId, "");
  assert.equal(projected.rows[0].rate, "");
  assert.equal(projected.rows[1], oldRow);
  assert.equal(draft.rows[0].toId, "closed");
});
