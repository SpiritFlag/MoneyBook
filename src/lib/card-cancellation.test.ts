import test from "node:test";
import assert from "node:assert/strict";
import { createBookRepository, type Book } from "./expense-repository";
import { newExpense, monthAmount, type Expense } from "./expense";
import { newAsset } from "./asset";
import { newOperation, newRow, operationSchema, netConsumption, consumptionRecords, statementRows, statementTotal, statementCancellationTotal, statementWithdrawalAmount, operationPostings, validateOperations, sharedRemaining, remainingCardAmount, type OperationInput } from "./operations";

const date = "2026-10-10";
const metadata = { revision: 1, createdAt: date, updatedAt: date };
const expense: Expense = { ...newExpense(date), ...metadata, id: "purchase", title: "가상 구매", paymentMethod: "card", paidAmount: "100000" };
function setup(paid = false) {
  let saved: Book = {
    version: 1, gameCurrencies: [], cards: [], loans: [],
    expenses: [structuredClone(expense)],
    assets: [{ ...newAsset(date), ...metadata, id: "bank", name: "가상 계좌", kind: "account", currency: "KRW" }],
    operations: [operationSchema.parse({ ...newOperation("statement", "2026-11-20"), ...metadata, id: "bill", card: "card", month: "2026-11", start: "2026-10-01", end: "2026-10-31", selected: [expense.id], amount: "100000", verified: true, payment: paid ? { assetId: "bank", date: "2026-11-20", time: null, amount: "100000" } : null })],
  };
  const repository = createBookRepository({ read: async () => structuredClone(saved), transact: async action => action(structuredClone(saved), async book => { saved = structuredClone(book); }) });
  return { repository, read: () => structuredClone(saved) };
}
function cancel(patch: Partial<OperationInput> = {}): OperationInput {
  return { ...newOperation("cancel", "2026-11-21"), title: "가상 구매 취소", sourceId: expense.id, sourceRevision: 1, cancelScope: "partial", amount: "30000", ...patch };
}

test("출금 전 부분취소는 원래 소비와 검산된 미납 명세서만 줄이고 이후 납부할 수 있다", async () => {
  const { repository, read } = setup();
  await repository.saveOperation(cancel(), "partial", null);
  let book = read();
  assert.equal(book.expenses[0].paidAmount, "100000");
  assert.equal(netConsumption(book.expenses[0], book.operations), 70000);
  assert.equal(book.operations[0].amount, "70000");
  assert.equal(book.operations[0].revision, 2);
  assert.equal(statementRows(book.operations[0], book, "bill")[0].amount, 70000);
  assert.equal(monthAmount(consumptionRecords(book.expenses, book.operations)[0], "2026-10"), 70000);
  await repository.saveOperation({ ...book.operations[0], payment: { assetId: "bank", date: "2026-11-22", time: null, amount: "70000" } }, "bill", 2);
  book = read();
  validateOperations(book);
  assert.equal(operationPostings(book.operations, book.assets)[0].amount, -70000);
});

test("출금 전 전액취소는 지출과 기존 부분취소를 삭제하고 미납 명세서도 함께 정리한다", async () => {
  const { repository, read } = setup();
  await repository.saveOperation(cancel(), "partial", null);
  await repository.saveOperation(cancel({ cancelScope: "full", amount: "70000" }), "full", null);
  const book = read();
  assert.equal(book.expenses.length, 0);
  assert.equal(book.operations.length, 1);
  assert.deepEqual(book.operations[0].selected, []);
  assert.equal(book.operations[0].amount, "0");
  validateOperations(book);
});

for (const [scope, amount, net] of [["full", "100000", 0], ["partial", "30000", 70000]] as const) {
  test(`출금 후 ${scope} 취소는 과거 납부를 보존하고 다음 명세서에 음수 매출을 한 번 반영한다`, async () => {
    const { repository, read } = setup(true);
    await repository.saveOperation(cancel({ cancelRoute: "credit", cancelScope: scope, amount, month: "2026-12" }), "credit", null);
    let book = read();
    assert.equal(netConsumption(book.expenses[0], book.operations), net);
    assert.equal(book.operations[0].amount, "100000");
    assert.equal(book.operations[0].payment?.amount, "100000");
    const next = { ...newOperation("statement", "2026-12-20"), card: "card", month: "2026-12", start: "2026-11-01", end: "2026-11-30", selected: ["cancel:credit"], amount: `-${amount}`, verified: true };
    assert.equal(statementRows(next, book)[0].amount, -Number(amount));
    await repository.saveOperation(next, "next-bill", null);
    book = read();
    assert.equal(statementRows({ ...next, month: "2027-01" }, book).length, 0);
    assert.equal(operationPostings(book.operations, book.assets).length, 1);
    assert.equal(monthAmount(consumptionRecords(book.expenses, book.operations)[0], "2026-12"), undefined);
  });
}

test("부분취소 누적 뒤 잔액 전액취소와 중복·초과·0원·잘못된 반영월을 검증한다", async () => {
  const { repository, read } = setup(true);
  const credit = cancel({ cancelRoute: "credit", month: "2026-12" });
  await repository.saveOperation(credit, "first", null);
  await repository.saveOperation(credit, "first", null);
  assert.equal(read().operations.length, 2);
  for (const patch of [{ amount: "80000" }, { amount: "0" }, { month: "2026-11" }, { date: "2026-11-19" }, { date: "2027-01-01" }, { sourceRevision: 2 }, { cancelRoute: "exclude" as const }]) {
    await assert.rejects(repository.saveOperation({ ...credit, ...patch }, "invalid", null));
    assert.equal(read().operations.length, 2);
  }
  await repository.saveOperation({ ...credit, amount: "20000" }, "second", null);
  await repository.saveOperation({ ...credit, cancelScope: "full", amount: "50000" }, "last", null);
  const book = read();
  validateOperations(book);
  assert.equal(netConsumption(book.expenses[0], book.operations), 0);
  assert.equal(statementRows({ ...newOperation("statement", "2026-12-20"), card: "card", month: "2026-12" }, book).reduce((sum, row) => sum + (row.amount ?? 0), 0), -100000);
  await assert.rejects(repository.saveOperation(credit, "duplicate", null));
});

test("출금 전 일부 취소→납부→나머지 취소는 실제 납부 잔액만 다음 명세서에 반영한다", async () => {
  const { repository, read } = setup();
  await repository.saveOperation(cancel({ date: "2026-11-19" }), "before", null);
  const bill = read().operations[0];
  await repository.saveOperation({ ...bill, payment: { assetId: "bank", date: "2026-11-20", time: null, amount: "70000" } }, "bill", bill.revision);
  await repository.saveOperation(cancel({ cancelScope: "full", amount: "70000", cancelRoute: "credit", month: "2026-12" }), "after", null);
  const book = read();
  validateOperations(book);
  assert.equal(netConsumption(book.expenses[0], book.operations), 0);
  assert.equal(statementRows({ ...newOperation("statement", "2026-12-20"), card: "card", month: "2026-12" }, book)[0].amount, -70000);
});

test("공동부담 부분취소는 본인 소비와 분담금 잔액의 기존 비율을 유지한다", () => {
  const shared = { ...expense, shared: true, ownAmount: "40000" };
  const operation = operationSchema.parse({ ...cancel(), ...metadata, id: "partial" });
  assert.equal(netConsumption(shared, [operation]), 28000);
  assert.equal(sharedRemaining(shared, [operation]), 42000);
});

test("원화 미확정 해외승인도 출금 전 전액취소로 삭제할 수 있다", async () => {
  let saved: Book = { version: 1, cards: [], loans: [], gameCurrencies: [], assets: [], operations: [], expenses: [{ ...expense, currency: "USD", paidAmount: "10.50", krwAmount: null }] };
  const repository = createBookRepository({ read: async () => structuredClone(saved), transact: async action => action(structuredClone(saved), async book => { saved = structuredClone(book); }) });
  await repository.saveOperation(cancel({ cancelScope: "full", amount: "0" }), "delete", null);
  assert.equal(saved.expenses.length, 0);
  assert.equal(saved.operations.length, 0);
});

test("발행 뒤 취소된 할인 매출은 명세서와 승인 원본을 보존하고 실제 출금에서만 청구액을 뺀다", async () => {
  const { repository, read } = setup();
  const draft = { ...read().operations[0], billingDiscounts: [{ rowId: expense.id, amount: "5000" }],
    fee: "1000", feeChecked: true, amount: "96000", preWithdrawalCancelled: [expense.id], verified: false };
  await repository.saveOperation(draft, "bill", 1);
  const saved = operationSchema.parse(read().operations[0]);
  assert.deepEqual(saved.preWithdrawalCancelled, [expense.id]);
  assert.equal(netConsumption(expense, [saved]), 100000);
  const rows = statementRows(saved, read(), saved.id);
  assert.equal(rows[0].amount, 100000);
  assert.equal(statementTotal(saved, rows), 96000);
  assert.equal(statementCancellationTotal(saved, rows), 95000);
  assert.equal(statementWithdrawalAmount(saved, rows), 1000);
  assert.equal(statementWithdrawalAmount({ ...saved, amount: "" }, rows), null);
  await repository.saveOperation({ ...saved, verified: true }, "bill", saved.revision);
  const verified = read().operations[0];
  assert.equal(read().expenses[0].paidAmount, "100000");
  assert.equal(netConsumption(expense, [verified]), 0);
  assert.deepEqual(operationPostings([verified], read().assets), []);
  const payment = { assetId: "bank", date: "2026-11-20", time: null, amount: "96000" };
  await assert.rejects(repository.saveOperation({ ...verified, payment }, "bill", verified.revision), /실제 납부액/);
  await repository.saveOperation({ ...verified, payment: { ...payment, amount: "1000" } }, "bill", verified.revision);
  const paid = read();
  assert.equal(paid.operations[0].amount, "96000");
  assert.deepEqual(operationPostings(paid.operations, paid.assets).map(row => row.amount), [-1000]);
  assert.equal(remainingCardAmount(expense, paid.operations), 0);
  assert.deepEqual(statementRows({ ...newOperation("statement", "2026-12-20"), card: "card" }, paid), []);
  for (const cancelRoute of ["exclude", "credit", "refund"] as const) {
    await assert.rejects(repository.saveOperation(cancel({ cancelRoute, month: "2026-12" }), "duplicate", null), /이미.*취소/);
  }
  assert.deepEqual(read(), paid);
});

test("기존 부분 청구 제외 후 발행된 잔액도 전액 취소할 수 있으며 표시를 해제하면 소비가 복원된다", async () => {
  const { repository, read } = setup();
  await repository.saveOperation(cancel({ date: "2026-11-15" }), "partial", null);
  const bill = read().operations[0];
  await repository.saveOperation({ ...bill, preWithdrawalCancelled: [expense.id] }, bill.id, bill.revision);
  let book = read();
  const marked = book.operations[0];
  assert.equal(marked.amount, "70000");
  assert.equal(statementWithdrawalAmount(marked, statementRows(marked, book, marked.id)), 0);
  assert.equal(netConsumption(expense, book.operations), 0);
  assert.deepEqual(operationPostings(book.operations, book.assets), []);
  // An older editor can update a memo without clearing an unfamiliar field.
  await repository.saveOperation({ ...marked, preWithdrawalCancelled: undefined, memo: "납부 확인" }, marked.id, marked.revision);
  const edited = read().operations[0];
  assert.deepEqual(edited.preWithdrawalCancelled, [expense.id]);
  await repository.saveOperation({ ...edited, preWithdrawalCancelled: [] }, edited.id, edited.revision);
  book = read();
  assert.equal(netConsumption(expense, book.operations), 70000);
  assert.equal(statementWithdrawalAmount(book.operations[0], statementRows(book.operations[0], book, marked.id)), 70000);
});

test("출금 전 매출취소는 중복·미체크·이월·원화 미확정·기존 취소전표를 거부한다", async () => {
  const { repository, read } = setup(true);
  const paid = read().operations[0];
  const marked = { ...paid, preWithdrawalCancelled: [expense.id], payment: null };
  for (const patch of [
    { preWithdrawalCancelled: [expense.id, expense.id] },
    { selected: [], verified: false, deferred: [] },
    { selected: [], verified: false, deferred: [expense.id] },
    { preWithdrawalCancelled: ["unknown"], selected: ["unknown"], verified: false },
  ]) {
    await assert.rejects(repository.saveOperation({ ...marked, ...patch }, marked.id, marked.revision), /취소/);
  }
  assert.throws(() => validateOperations({ ...read(), expenses: [{ ...expense, currency: "USD", krwAmount: null }],
    operations: [{ ...marked, verified: false }] }, marked.id), /원화/);
  await repository.saveOperation(cancel({ cancelRoute: "credit", month: "2026-12" }), "slip", null);
  await assert.rejects(repository.saveOperation(marked, marked.id, marked.revision), /취소/);
  const next = { ...marked, id: "next", month: "2026-12", selected: ["cancel:slip"], preWithdrawalCancelled: ["cancel:slip"], amount: "-30000" };
  await assert.rejects(repository.saveOperation(next, next.id, null), /취소/);
  assert.equal(read().operations[0].payment?.amount, "100000");
});

test("신용카드 충전 승인 취소는 명세서의 출금액과 충전자산의 실제 수령 기록을 구분한다", () => {
  const book = setup().read();
  book.cards = [{ ...metadata, id: "credit", kind: "credit", name: "card", issuer: "", assetId: null }];
  const transfer = operationSchema.parse({ ...newOperation("transfer", date), ...metadata, id: "charge",
    rows: [{ ...newRow(date, "topup"), cardId: "credit", toId: "bank", amount: "20000", received: "21000" }] });
  const rowId = "transfer:charge/topup";
  const bill = { ...book.operations[0], selected: [expense.id, rowId], amount: "120000", preWithdrawalCancelled: [rowId] };
  book.operations = [transfer, bill];
  validateOperations(book, bill.id);
  assert.equal(statementWithdrawalAmount(bill, statementRows(bill, book, bill.id)), 100000);
  assert.deepEqual(operationPostings(book.operations, book.assets).map(row => row.amount), [21000]);
});
