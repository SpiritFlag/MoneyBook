import { z } from "zod";
import { createBookRepository, RepositoryError, type Book, type BookStorage } from "./expense-repository";
import { expenseInputSchema, receiptSummary, toMinor, type ExpenseInput } from "./expense";
import { toSeoulExpense, type ExpenseTimeDraft } from "./expense-time";
import { sharedDraftSchema } from "./shared-draft";
import { choices, expensePaymentId } from "./expense-payments";
import { cancelled } from "./operations";

// The outer storage transaction owns the single durable write, including removal
// of a finalized draft, provenance, and the retry receipt. Run all ordinary
// repository validations on its isolated working copy before committing.
export function stagedRepository(book: Book) {
  return createBookRepository({
    read: async () => book,
    transact: run => run(book, async () => {}),
  });
}

export function requireDraft(book: Book, id: string, revision: number) {
  const draft = book.expenseDrafts?.find(d => d.id === id);
  if (!draft || draft.revision !== revision)
    throw new RepositoryError("다른 화면에서 초안이 바뀌었거나 이미 확정됐어요. 최신 내용을 확인해 주세요.", 409);
  return draft;
}

export function draftProblems(book: Book, draft: ExpenseTimeDraft) {
  const issues: string[] = [];
  if (!draft.title.trim()) issues.push("거래명 확인");
  if (!draft.paidAmount) issues.push("결제 금액 확인");
  if (!draft.paymentDate) issues.push("결제일 확인");
  const payment = choices(book).find(p => p.id === expensePaymentId(draft, book));
  if (!payment) issues.push("결제수단 확인");
  else if (payment.assetId !== draft.assetId || (payment.assetId && payment.currency !== draft.currency) || payment.kind !== draft.paymentKind)
    issues.push("결제수단 및 통화 확인");
  if (draft.topup?.fromId && book.assets.some(a => a.id === draft.topup?.fromId && a.hidden)) issues.push("충전 출발 자산 다시 선택");
  if (draft.topup && (!draft.topup.amount || !draft.topup.received ||
      !(draft.topup.fromId || draft.topup.cardId || draft.topup.debitCardId))) issues.push("충전 정보 확인");
  if (draft.items.some(item => !item.unitPrice || !item.name)) issues.push("상품명과 단가 확인");
  if ((draft.items.length || draft.adjustments.length) && receiptSummary(draft).status !== "matched")
    issues.push("상품·할인 합계와 결제액 확인");
  if (!issues.length) {
    try {
      const parsed = expenseInputSchema.safeParse(toSeoulExpense(draft));
      if (!parsed.success) issues.push(parsed.error.issues[0].message);
    } catch (error) { issues.push(error instanceof Error ? error.message : "일시 확인"); }
  }
  return issues;
}

export function putDraft(book: Book, id: string, revision: number | undefined, expense: ExpenseTimeDraft, issues = draftProblems(book, expense)) {
  if (revision !== undefined) requireDraft(book, id, revision);
  else if (book.expenseDrafts?.some(d => d.id === id) || book.expenses.some(e => e.id === id))
    throw new RepositoryError("이미 사용한 초안 ID예요.", 409);
  const draft = sharedDraftSchema.parse({ id, revision: (revision ?? 0) + 1, updatedAt: new Date().toISOString(), expense, issues });
  book.expenseDrafts = [draft, ...(book.expenseDrafts ?? []).filter(d => d.id !== id)];
  return draft;
}

export function duplicateExpenses(book: Book, input: ExpenseInput) {
  const normalize = (s: string) => s.trim().toLowerCase().replace(/\s/g, "");
  return book.expenses.filter(e => e.paymentDate === input.paymentDate &&
    e.currency === input.currency && toMinor(e.paidAmount, e.currency) === toMinor(input.paidAmount, input.currency) &&
    (normalize(e.title) === normalize(input.title) || (e.time && e.time === input.time && e.paymentMethod === input.paymentMethod)) &&
    !cancelled(e.id, book.operations)).map(e => ({ id: e.id, title: e.title, paymentDate: e.paymentDate, time: e.time,
      paymentMethod: e.paymentMethod, currency: e.currency, amount: e.paidAmount }));
}
export class PossibleDuplicate extends RepositoryError {
  constructor(public candidates: ReturnType<typeof duplicateExpenses>) {
    const first = candidates[0];
    super([first.paymentDate, first.time, first.title, first.amount, first.currency, first.paymentMethod].filter(Boolean).join(" ") +
      " 기록이 이미 있어요. 다른 결제인지 확인해 주세요.", 409);
  }
}

export async function postExpense(book: Book, id: string, expense: ExpenseInput, allowDuplicate = false) {
  const debitChanged = expense.paymentKind === "debit" && !book.cards.some(c => c.kind === "debit" && c.id === expense.debitCardId && c.assetId === expense.assetId);
  const hidden = book.assets.some(a => a.hidden && (a.id === expense.assetId || a.id === expense.topup?.fromId));
  if (debitChanged || hidden) throw new RepositoryError("결제수단이나 충전 계좌가 바뀌었어요. 다시 선택해 주세요.", 409);
  if (expense.topup?.debitCardId && !book.cards.some(c => c.kind === "debit" && c.id === expense.topup?.debitCardId && c.assetId === expense.topup?.fromId))
    throw new RepositoryError("충전 체크카드와 연결 계좌를 다시 확인해 주세요.", 409);
  const duplicates = duplicateExpenses(book, expense);
  if (duplicates.length && !allowDuplicate) throw new PossibleDuplicate(duplicates);
  if (book.expenses.some(e => e.id === id)) throw new RepositoryError("이미 사용된 지출 ID예요.", 409);
  await stagedRepository(book).save(expense, id, null);
  const created = book.expenses.find(e => e.id === id)!;
  created.createdVia = "mcp";
  for (const op of book.operations) if (op.parentId === id) op.createdVia = "mcp";
  book.expenseDrafts = book.expenseDrafts?.filter(d => d.id !== id);
  return created;
}

export const finalizeFields = { id: z.uuid(), allowDuplicate: z.boolean().optional() };
export async function finalizeFromEditor(storage: BookStorage, id: string, revision: number,
  input: (book: Book) => ExpenseInput, allowDuplicate = false) {
  return storage.transact(async (book, persist) => {
    const expense = input(book);
    if (book.expenses.some(e => e.id === id && e.createdVia === "mcp")) {
      // A client may have lost the success response. Compare the complete input.
      await stagedRepository(book).save(expense, id, null);
      return book.expenses;
    }
    const original = requireDraft(book, id, revision).expense;
    if (original.debitCardId && original.debitCardId === expense.debitCardId && original.assetId !== expense.assetId)
      throw new RepositoryError("체크카드 연결 계좌가 바뀌었어요. 웹에서 결제수단을 다시 선택하고 초안을 저장해 주세요.", 409);
    await postExpense(book, id, expense, allowDuplicate);
    await persist(book);
    return book.expenses;
  });
}
