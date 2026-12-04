import { bookReview } from "./book-review";
import { formatMinor, formatMoney } from "./expense";
import type { Book } from "./expense-repository";

export function mobileReview(book: Book) {
  const groups = bookReview(book.expenses, book.operations);
  return {
    title: "정리할 일",
    checking: groups.filter(group => group.state === "check").reduce((sum, group) => sum + group.items.length, 0),
    waiting: groups.filter(group => group.state === "waiting").reduce((sum, group) => sum + group.items.length, 0),
    rows: groups.flatMap(group => group.items.map(item => ({
      id: item.href.slice(item.href.lastIndexOf("/") + 1),
      kind: item.href.startsWith("/transactions/") ? "expense" as const : "operation" as const,
      tone: "neutral" as const,
      title: item.title,
      subtitle: [group.title, item.date, item.action].join(" · "),
      amount: typeof item.amount === "string"
        ? formatMoney(item.amount, item.currency, book.gameCurrencies)
        : formatMinor(item.amount, item.currency, book.gameCurrencies),
      date: item.date,
    }))),
  };
}
