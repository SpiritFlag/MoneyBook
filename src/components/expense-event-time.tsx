import type { ReactNode } from "react";
import type { ExpenseInput } from "@/lib/expense";
import { zoneLabel } from "@/lib/expense-time";

export { separateExpenseEvents } from "@/lib/expense-time";

type Props = {
  expense: ExpenseInput;
  event: "payment" | "use";
  bookDay?: string;
  children: ReactNode;
};

// Keep the existing domestic date format. On a travel day, show both calendar
// dates whenever either differs from the selected day or from the other clock.
export function ExpenseEventTime({ expense, event, bookDay, children }: Props) {
  const payment = event === "payment";
  const local = payment ? expense.paymentLocal : expense.useLocal;
  if (!local) return <>{expense.paymentLocal || expense.useLocal ? "한국 " : ""}{children}</>;
  const date = payment ? expense.paymentDate : expense.useDate;
  const time = payment ? expense.time : expense.useTime;
  const sameDay = bookDay === local.date && bookDay === date;
  function calendarDay(value: string) {
    return bookDay && bookDay.slice(0, 4) === value.slice(0, 4) ? value.slice(5).replace("-", ".") : value;
  }
  return <span className="break-words tabular-nums">
    <span className="font-medium text-foreground">{zoneLabel(local.timeZone)} </span>
    {sameDay && local.time ? "" : `${calendarDay(local.date)} `}{local.time ?? "시각 미확인"}
    {time && local.time ? <span className="block text-xs text-muted-foreground">한국 {sameDay ? "" : `${calendarDay(date)} `}{time}</span> : null}
  </span>;
}
