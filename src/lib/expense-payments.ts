import type { Book } from "./expense-repository";
import type { ExpenseInput } from "./expense";

type PaymentChoice = { id: string; name: string; kind: string; currency: string; assetId: string | null };

export function choices(book: Book): PaymentChoice[] {
  return [
    ...book.cards.flatMap(card => {
      const source = card.kind === "debit" ? book.assets.find(asset => asset.id === card.assetId && asset.kind === "account") : undefined;
      if (card.kind === "debit" && (!source || source.hidden)) return [];
      return [{ id: "card:" + card.id, name: card.name, kind: card.kind === "debit" ? "debit" : "card", currency: source?.currency ?? "KRW", assetId: source?.id ?? null }];
    }),
    ...book.assets.filter(asset => !asset.hidden).map(asset => ({
      id: "asset:" + asset.id, name: asset.name, kind: asset.kind, currency: asset.currency, assetId: asset.id,
    })),
    { id: "cash", name: "현금 (자산 연결 없음)", kind: "cash", currency: "KRW", assetId: null },
  ];
}

export function expensePaymentId(expense: ExpenseInput, book: Book) {
  if (expense.debitCardId) return "card:" + expense.debitCardId;
  if (expense.assetId) return "asset:" + expense.assetId;
  if (expense.paymentKind === "card") {
    const card = book.cards.find(item => item.kind === "credit" && item.name === expense.paymentMethod);
    if (card) return "card:" + card.id;
  }
  if (expense.paymentKind === "cash" && expense.paymentMethod === "현금") return "cash";
  return "keep";
}
