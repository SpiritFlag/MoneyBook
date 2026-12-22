import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { withMcpAuth } from "mcp-handler";
import { mcpAuthOptions, oauthIdentity } from "./mcp-auth";
import { newExpense } from "./expense";
import { newAsset } from "./asset";
import { storedSchema, type Book, type BookStorage } from "./expense-repository";
import { finalizeFromEditor, putDraft, requireDraft } from "./draft-service";
import { mobileExpenseInput, mobileSection, simpleMobileDraftSchema } from "./mobile-book";
import { createMoneybookMcpHandler } from "./mcp-server";
import { writeRecord, type WriteName } from "./mcp-writes";
import { toSeoulExpense } from "./expense-time";
import { operationPostings } from "./operations";

const date = "2026-12-01";
const stamp = { revision: 1, createdAt: date, updatedAt: date };
const card = { ...stamp, id: randomUUID(), name: "여행카드", issuer: "", kind: "credit" };
const bank = { ...newAsset(date), ...stamp, name: "테스트 계좌", id: "bank" };
const sale = { title: "카페", category: "food", paymentDate: date, amount: "3200", paymentId: "asset:wallet" };
function setup(enabled = true) {
  let book: Book = storedSchema.parse({
    version: 1, mcpWriteEnabled: enabled, expenses: [], cards: [card],
    assets: [bank, { ...bank, id: "wallet", name: "간편결제", kind: "stored" }],
  });
  let revision = 7;
  const storage: BookStorage = {
    read: async () => structuredClone(book),
    transact(run) {
      return run(structuredClone(book), async next => { book = storedSchema.parse(next); revision++; }, revision);
    },
  };
  const snapshot = async () => ({ book: await storage.read(), revision: String(revision) });
  const write = (tool: WriteName, input: object) => writeRecord(storage, tool, { requestId: randomUUID(), expectedRevision: String(revision), ...input });
  return { storage, snapshot, read: () => book, write };
}

test("SDK: 21 tools, account opt-in, strict owner isolation, revisions, no preview writes, draft → patch → post → retry", async () => {
  const a = setup(), b = setup(false);
  const account = (id: string) => id === "user_A" ? a : b;
  const resource = "https://book.example/mcp", clientId = "example-app";
  const config = { resource, issuer: "https://issuer.example", allowedClientIds: new Set([clientId]) };
  const handler = withMcpAuth(createMoneybookMcpHandler(id => account(id).snapshot(), undefined, id => account(id).storage),
    async (_, bearer) => bearer ? oauthIdentity({ subject: bearer, clientId, scopes: ["profile"], revoked: false,
      expired: false, expiration: 4000000000, aud: [resource] }, bearer, config) : undefined, mcpAuthOptions(config));
  async function connect(user: string) {
    const client = new Client({ name: "write-test", version: "1" });
    await client.connect(new StreamableHTTPClientTransport(new URL(resource), {
      requestInit: { headers: { authorization: "Bearer " + user } },
      fetch: async (args, init) => handler(new Request(args, init)),
    }));
    return client;
  }
  const owner = await connect("user_A"), other = await connect("user_B");
  async function call(name: string, args: object = {}, client = owner, error = false) {
    const res = await client.callTool({ name, arguments: { ...args } });
    assert.equal(Boolean(res.isError), error, JSON.stringify(res.content));
    return (res.structuredContent as { data: Record<string, unknown> }).data;
  }
  try {
    const list = (await owner.listTools()).tools;
    assert.equal(list.length, 21);
    assert.equal(list.filter(t => t.annotations?.readOnlyHint).length, 10);
    assert.equal(list.some(t => /delete|buddy_review|save_operation/.test(t.name)), false);
    assert.deepEqual((await call("get_book_overview", {}, other)).allowedWrites, []);
    assert.equal(((await call("get_book_overview")).allowedWrites as string[]).length, 11);
    const before = await a.snapshot();
    const preview = await call("prepare_expense", { ...sale, time: "04:59" });
    assert.equal((preview.preview as { bookDate: string }).bookDate, "2026-11-30");
    assert.deepEqual(await a.snapshot(), before);
    const draft = { title: "카페", items: [{ name: "차" }], requestId: preview.requestId, expectedRevision: "7" };
    assert.equal((await call("save_expense_draft", draft, other, true)).code, "write_disabled");
    assert.equal((await other.callTool({ name: "save_expense_draft", arguments: { ...draft, userId: "user_A" } })).isError, true);
    const first = await call("save_expense_draft", draft);
    assert.equal(first.status, "draft");
    assert.equal(first.posted, false);
    assert.equal(first.revision, 1);
    assert.equal((await call("list_expense_drafts", {}, other)).total, 0);
    assert.equal((await call("list_pending_reviews", { group: "drafts" })).total, 1);
    assert.equal((await call("save_expense_draft", draft)).replayed, true);
    assert.equal((await call("save_expense_draft", { ...draft, title: "다른 거래" }, owner, true)).code, "conflict");
    const patch = { ...sale, items: [{ name: "차", unitPrice: "3200" }], draftId: first.id, draftRevision: 1, requestId: randomUUID() };
    assert.equal((await call("save_expense_draft", { ...patch, expectedRevision: "7" }, owner, true)).code, "book_changed");
    const second = await call("save_expense_draft", { ...patch, expectedRevision: first.bookRevision });
    assert.equal(a.read().expenses.length, 0);
    const post = { draftId: first.id, draftRevision: 2, requestId: randomUUID(), expectedRevision: second.bookRevision };
    assert.equal((await call("finalize_expense_draft", { ...post, draftRevision: 1 }, owner, true)).code, "conflict");
    const posted = await call("finalize_expense_draft", post);
    assert.equal(posted.posted, true);
    assert.equal((await call("finalize_expense_draft", post)).replayed, true);
    assert.equal(a.read().expenses[0].createdVia, "mcp");
    assert.equal(a.read().expenses.length, 1);
    assert.equal(a.read().expenseDrafts?.length, 0);
    assert.equal((await call("record_expense", { ...sale, requestId: randomUUID(), expectedRevision: posted.bookRevision }, owner, true)).code, "possible_duplicate");
    await call("record_income", { assetId: "bank", amount: "100", date, title: "입금", incomeCategory: "employment", requestId: randomUUID(), expectedRevision: posted.bookRevision });
    assert.equal(a.read().operations[0].createdVia, "mcp");
    assert.equal(b.read().expenses.length, 0);
    await a.storage.transact(async (book, persist) => { book.mcpWriteEnabled = false; await persist(book); });
    assert.equal((await call("finalize_expense_draft", post, owner, true)).code, "write_disabled");
  } finally { await owner.close(); await other.close(); }
});

test("미상 단가와 검산 불일치는 초안에만 보존하고 연결 충전과 지출은 함께 저장한다", async () => {
  const { write, read, snapshot } = setup();
  for (const item of [{ name: "책" }, { name: "책", unitPrice: "5000" }]) {
    const r = await write("record_expense", { ...sale, items: [item] });
    assert.equal(r.status, "draft");
    await assert.rejects(write("finalize_expense_draft", { draftId: r.id, draftRevision: 1 }));
  }
  assert.equal(read().expenses.length, 0);
  assert.equal(read().operations.length, 0);
  const before = await snapshot();
  const topup = { sameTime: true, amount: "10000", received: "10000", fromId: "missing" };
  await assert.rejects(write("record_expense", { ...sale, topup }));
  assert.deepEqual(await snapshot(), before);
  const r = await write("record_expense", { ...sale, topup: { ...topup, fromId: "bank" } });
  assert.equal(read().operations[0].parentId, r.id);
  assert.equal(read().operations[0].createdVia, "mcp");
  assert.deepEqual(operationPostings(read().operations, read().assets).map(p => p.amount).sort((a,b) => a-b), [-10000,10000]);
  await write("record_expense", { basedOn: r.id, amount: "1200", paymentDate: "2026-12-02" });
  assert.equal(read().expenses[0].topup, null);
  assert.equal(read().expenses[0].paymentMethod, "간편결제");
  assert.equal(read().operations.length, 1);
});

test("이용·결제 현지 시각, 원화 미확정 보존 및 기존 지출 보완 권한", async () => {
  const { write, read } = setup();
  const { id } = await write("record_expense", { ...sale, paymentId: "card:" + card.id, paymentTimeZone: "Asia/Kuching",
    time: "23:30", amount: "12.50", currency: "MYR", useDate: "2026-12-05", useTimeZone: "Asia/Tokyo", useTime: "17:30" });
  assert.equal(read().expenses[0].paymentDate, "2026-12-02");
  assert.equal(read().expenses[0].useDate, "2026-12-05");
  assert.equal(read().expenses[0].krwAmount, null);
  await assert.rejects(write("update_expense_details", { expenseId: id, revision: 1, amount: "5" }));
  await write("update_expense_details", { expenseId: id, revision: 1, memo: "검산", appendItems: [{ name: "차", unitPrice: "12.5" }] });
  await assert.rejects(write("update_expense_details", { expenseId: id, revision: 1, memo: "충돌" }));
  await write("confirm_krw_amount", { expenseId: id, revision: 2, krwAmount: "4300" });
  assert.equal(read().expenses[0].paidAmount, "12.50");
  assert.equal(read().expenses[0].createdVia, "mcp");
  assert.equal(read().expenses[0].items[0].name, "차");
});

test("전월 기간형 결제는 실결제 확인 필수, 이용 종료일 이동 및 같은 달 중복 거절", async () => {
  const { write, read } = setup();
  read().expenses.push({ ...newExpense("2026-11-01"), ...stamp, id: "previous", title: "통신", monthlyRecurring: true,
    useKind: "period", useEnd: "2026-11-30", paidAmount: "3000", paymentMethod: card.name });
  const input = { sourceId: "previous", paymentDate: date, amount: "3400" };
  await assert.rejects(write("record_recurring_expense", input));
  await write("record_recurring_expense", { ...input, paymentConfirmed: true });
  assert.equal(read().expenses[0].recurringSourceId, "previous");
  assert.equal(read().expenses[0].useEnd, "2026-12-31");
  await assert.rejects(write("record_recurring_expense", { ...input, amount: "3500", paymentConfirmed: true }));
});

test("웹 편집 충돌과 Android 오프라인 재전송에도 초안이 한 번만 확정된다", async () => {
  const { write, read, storage } = setup();
  const { id } = await write("save_expense_draft", { ...sale, paymentTimeZone: "Asia/Kuching", time: "23:32" });
  const initial = requireDraft(read(), id, 1);
  const changed = putDraft(read(), id, 1, { ...initial.expense, memo: "웹 보완" });
  await assert.rejects(finalizeFromEditor(storage, id, 1, () => toSeoulExpense(initial.expense)), { status: 409 });
  const section = mobileSection(read(), "review");
  assert.ok("drafts" in section);
  const draft = simpleMobileDraftSchema.parse(section.drafts[0]);
  assert.equal(draft.expenseDetails?.paymentTimeZone, "Asia/Kuching");
  const submit = () => finalizeFromEditor(storage, id, changed.revision, book => mobileExpenseInput(book, draft));
  await submit();
  await submit();
  assert.equal(read().expenses.length, 1);
  assert.equal(read().expenses[0].memo, "웹 보완");
  assert.equal(read().expenses[0].paymentDate, "2026-12-02");
  assert.equal(read().expenseDrafts?.length, 0);
  await assert.rejects(finalizeFromEditor(storage, id, 2, () => ({ ...toSeoulExpense(changed.expense), memo: "다른 입력" })), { status: 409 });
});

test("명세 보완은 과거 원화 평가와 연결 충전 원본을 다시 계산하지 않는다", async () => {
  const { write, read } = setup();
  read().gameCurrencies.push({ code: "PT", revision: 1, fixedRate: "60000" });
  read().assets.push({ ...bank, kind: "stored", id: "pass", currency: "PT", name: "운동권" });
  const { id } = await write("record_expense", { ...sale, amount: "1", paymentId: "asset:pass", currency: "PT",
    topup: { fromId: "bank", amount: "600000", received: "10", sameTime: true } });
  assert.equal(read().expenses[0].krwAmount, "60000");
  const linked = structuredClone(read().operations);
  read().gameCurrencies[0].fixedRate = "75000";
  await write("update_expense_details", { expenseId: id, revision: 1, memo: "1회" });
  assert.equal(read().expenses[0].krwAmount, "60000");
  assert.deepEqual(read().operations, linked);
});

test("초안 생성 후 계좌와 통화가 바뀌면 기존 숫자를 다른 자산에 적용하지 않는다", async () => {
  const { write, read } = setup();
  const debit = { ...stamp, id: randomUUID(), issuer: "", kind: "debit" as const, name: "체크", assetId: "bank" };
  read().cards.push(debit);
  read().assets.push({ ...bank, id: "another", name: "다른 통장" });
  const { id } = await write("save_expense_draft", { ...sale, paymentId: "card:" + debit.id });
  read().cards[1].assetId = "another";
  const key = { draftId: id, draftRevision: 1 };
  await assert.rejects(write("finalize_expense_draft", key));
  await assert.rejects(write("save_expense_draft", { ...key, currency: "JPY" }));
  await write("save_expense_draft", { ...key, memo: "보완" });
  assert.equal(read().expenseDrafts?.[0].expense.assetId, "bank");
  assert.equal(read().expenses.length, 0);
  await write("save_expense_draft", { ...key, draftRevision: 2, paymentId: "card:" + debit.id });
  await write("finalize_expense_draft", { ...key, draftRevision: 3 });
  assert.equal(read().expenses[0].assetId, "another");
});

test("결제일이 없던 초안에 날짜를 보완하면 동시 충전도 그 날짜로 확정한다", async () => {
  const { write, read } = setup();
  const { id } = await write("save_expense_draft", { ...sale, paymentDate: undefined,
    topup: { sameTime: true, fromId: "bank", amount: "10000" } });
  await write("save_expense_draft", { draftId: id, draftRevision: 1, paymentDate: date, time: "17:20" });
  await write("finalize_expense_draft", { draftId: id, draftRevision: 2 });
  assert.equal(read().expenses[0].useDate, date);
  assert.equal(read().operations[0].rows[0].date, date);
  assert.equal(read().operations[0].rows[0].time, "17:20");
});
