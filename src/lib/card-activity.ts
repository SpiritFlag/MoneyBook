import type { Card } from "./card";
import { signedMinor } from "./asset";
import { toMinor, type Currency } from "./expense";
import { cancelled, cancellationAmount, cardAmount, installmentSchedule, statementCancellationTotal, statementRowMatchesExpense, statementRows, statementWithdrawalAmount, type BookData, type Operation } from "./operations";

export type CardActivity = {
  id: string;
  title: string;
  date: string;
  time: string | null;
  amount: string;
  currency: Currency;
  krwAmount: number | null;
  href: string;
  topup: boolean;
  cancelled: boolean;
  cancelledAmount?: number;
  installments?: { months: number; billed: number; paid: number };
  statement?: Operation;
  draft?: Operation;
};

export function cardStatements(card: Card, book: BookData) {
  return book.operations.filter(op => op.kind === "statement" && op.card === card.name)
    .sort((a, b) => b.month.localeCompare(a.month) || b.updatedAt.localeCompare(a.updatedAt));
}

export function statementPaymentSummary(
  statement: Operation,
  book: BookData,
  rows = statement.preWithdrawalCancelled?.length ? statementRows(statement, book, statement.id) : [],
) {
  const billedAmount = signedMinor(statement.amount, "KRW");
  const cancelledAmount = statementCancellationTotal(statement, rows);
  const withdrawalAmount = statement.payment ? toMinor(statement.payment.amount, "KRW") : statementWithdrawalAmount(statement, rows);
  const withdrawalLabel = withdrawalAmount !== null && withdrawalAmount < 0 ? "차감 후 잔액" : statement.payment ? "실제 출금액" : "출금 예정액";
  let status = "임시저장 · 대조 중";
  if (statement.payment) status = "납부 완료";
  else if (statement.verified) {
    status = withdrawalAmount !== null && withdrawalAmount <= 0 ? "검산 완료 · 출금 없음" : "검산 완료 · 납부 대기";
  }
  return { status, billedAmount, cancelledAmount, withdrawalAmount, withdrawalLabel };
}

// Approval dates and full payment amounts are independent of usage dates and personal shares.
export function cardActivity(card: Card, book: BookData, start = "", end = ""): CardActivity[] {
  const statements = cardStatements(card, book);
  const status = (id: string) => ({
    cancelled: cancelled(id, book.operations),
    statement: statements.find(op => op.verified && op.selected.some(rowId => statementRowMatchesExpense(rowId, id))),
    draft: statements.find(op => !op.verified && op.selected.some(rowId => statementRowMatchesExpense(rowId, id))),
  });
  const expenses: CardActivity[] = book.expenses
    .filter(e => card.kind === "debit" ? e.paymentKind === "debit" && e.debitCardId === card.id
      : e.paymentKind === "card" && e.paymentMethod === card.name)
    .map(e => {
      const schedule = e.installmentMonths ? installmentSchedule(e, book.operations) : [];
      return { id: e.id, title: e.title, date: e.paymentDate, time: e.time,
        amount: e.paidAmount, currency: e.currency, krwAmount: cardAmount(e),
        installments: e.installmentMonths ? { months: e.installmentMonths, billed: schedule.filter(row => row.statement).length, paid: schedule.filter(row => row.status === "paid").length } : undefined,
        href: `/transactions/${e.id}`, topup: false, cancelledAmount: cancellationAmount(e, book.operations), ...status(e.id) };
    });
  const topups: CardActivity[] = book.operations.filter(op => op.kind === "transfer").flatMap(op => op.rows
    .filter(row => card.kind === "debit" ? row.debitCardId === card.id : row.cardId === card.id)
    .map(row => {
      const id = `transfer:${op.id}/${row.id}`;
      const currency = card.kind === "debit" ? book.assets.find(a => a.id === row.fromId)?.currency ?? "KRW" : "KRW";
      return { id, title: `${op.title} · ${row.name || "카드 충전"}`, date: row.date, time: row.time,
        amount: row.amount, currency, krwAmount: currency === "KRW" ? toMinor(row.amount, "KRW") : null,
        href: op.parentId ? `/transactions/${op.parentId}` : `/records/${op.id}`, topup: true, ...status(id) };
    }));
  return [...expenses, ...topups].filter(row => (!start || row.date >= start) && (!end || row.date <= end))
    .sort((a, b) => b.date.localeCompare(a.date) || (b.time ?? "").localeCompare(a.time ?? "") || a.id.localeCompare(b.id));
}
