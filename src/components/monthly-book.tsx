"use client";
import { ExpenseEventTime } from "./expense-event-time";
import { useCurrencies } from "@/lib/use-currencies";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useBook } from "@/lib/use-operations";
import { consumptionRecords, expenseHref } from "@/lib/operations";
import { monthAmount, ownMinor, categories, categoryAmounts, type Category } from "@/lib/expense";
import { DemoNotice, LedgerState } from "./ledger-state";
import { Button } from "./ui/button";
export function MonthlyBook({ initialMonth }: { initialMonth: string }) {
  const { formatMinor } = useCurrencies();
  const query = useSearchParams();
  const raw = query.get("month") ?? "";
  const month = /^(19\d{2}|[2-9]\d{3})-(0[1-9]|1[0-2])$/.test(raw) ? raw : initialMonth;
  const { data: book, error, retry } = useBook();
  const data = book ? consumptionRecords(book.expenses, book.operations) : undefined;
  function select(value: string) { if (/^\d{4}-(0[1-9]|1[0-2])$/.test(value)) window.history.replaceState(null, "", `/month?month=${value}`); }
  function step(delta: number) { const [y, m] = month.split("-").map(Number); const date = new Date(Date.UTC(y, m - 1 + delta, 1)); if (date.getUTCFullYear() >= 1900 && date.getUTCFullYear() <= 9999) select(date.toISOString().slice(0, 7)); }
  const originals = new Map(book?.expenses.map(item => [item.id, item]));
  const entries = (data ?? []).map((item) => ({ item, original: originals.get(item.id) ?? item, amount: monthAmount(item, month) })).filter((entry) => entry.amount !== undefined);
  const normal = entries.filter(({ item }) => item.useKind === "once").reduce((sum, entry) => sum + (entry.amount ?? 0), 0);
  const recurring = entries.filter(({ item }) => item.useKind === "period").reduce((sum, entry) => sum + (entry.amount ?? 0), 0);
  const categoryTotals = new Map<Category, number>();
  for (const { item, amount } of entries) {
    for (const share of categoryAmounts(item, amount ?? null)) {
      if (share.amount !== null) categoryTotals.set(share.category, (categoryTotals.get(share.category) ?? 0) + share.amount);
    }
  }
  const pending = entries.filter((entry) => entry.amount === null).length;
  return <><header className="mb-7"><p className="mb-2 text-xs font-semibold tracking-widest text-primary">한 달의 소비를 한눈에</p><h1 className="text-3xl font-bold">월간 소비</h1><p className="mt-3 text-sm text-muted-foreground">일일 소비와 기간형 이용을 함께 살펴보세요.</p></header><section className="book-sheet overflow-hidden rounded-3xl bg-card"><div className="daily-summary p-6 sm:p-8"><div className="mb-6 flex items-center gap-2"><Button variant="ghost" size="icon" aria-label="이전 달" onClick={() => step(-1)}>‹</Button><label className="min-w-0"><span className="sr-only">조회 월</span><input type="month" min="1900-01" max="9999-12" className="form-control" value={month} onChange={(e) => select(e.target.value)} /></label><Button variant="ghost" size="icon" aria-label="다음 달" onClick={() => step(1)}>›</Button></div><p className="text-xs text-muted-foreground">확정된 내 소비</p><p className="mt-2 text-4xl font-bold text-primary tabular-nums">{data ? formatMinor(normal + recurring, "KRW") : "—"}</p><div className="mt-5 flex flex-wrap gap-x-8 gap-y-2 text-sm"><p>일일 소비 <strong>{formatMinor(normal, "KRW")}</strong></p><p>정기지출 <strong>{formatMinor(recurring, "KRW")}</strong></p></div>{pending ? <p className="mt-3 text-sm text-amber-800">원화 미확정 {pending}건 별도</p> : null}</div>{data && entries.length ? <section aria-label="월간 카테고리별 소비" className="border-b border-border/60 px-6 py-5 sm:px-8"><h2 className="text-sm font-semibold">카테고리별 소비</h2><dl className="mt-4 grid gap-x-8 gap-y-3 sm:grid-cols-2">{[...categoryTotals].sort((a, b) => b[1] - a[1]).map(([category, amount]) => <div key={category} className="flex justify-between gap-3 text-sm"><dt>{categories[category].label}</dt><dd className="font-medium tabular-nums">{formatMinor(amount, "KRW")}</dd></div>)}</dl><p className="mt-3 text-xs text-muted-foreground">혼합 지출은 상품별 분류로 나누고, 대출 원금과 원화 미확정 건은 제외해요.</p></section> : null}{!data ? <LedgerState error={error} retry={retry} /> : entries.length ? <ul className="space-y-1 p-3">{entries.map(({ item, original, amount }) => <li key={item.id}><Link href={expenseHref(item.id)} className="transaction-link flex items-center justify-between gap-4 rounded-2xl p-4 sm:p-5"><div className="min-w-0"><p className="mb-1 text-xs text-muted-foreground">{categories[item.category].label} · {item.useKind === "period" ? item.allocation === "annual" ? "연간 결제 배분" : item.allocation === "period-months" ? "이용기간 배분" : "정기지출" : <ExpenseEventTime expense={original} event="use">{item.useDate}</ExpenseEventTime>}</p><p className="break-words text-sm font-semibold">{item.title}</p>{item.useKind === "period" && original.paymentLocal ? <p className="mt-2 text-xs leading-5 text-muted-foreground">결제 <ExpenseEventTime expense={original} event="payment">{original.paymentDate}</ExpenseEventTime></p> : null}{item.category === "mixed" ? <p className="mt-2 text-xs leading-6 text-primary">{categoryAmounts(item, amount ?? null).map(row => `${categories[row.category].label} ${row.amount === null ? "원화 미확정" : formatMinor(row.amount, "KRW")}`).join(" · ")}</p> : null}</div><div className="shrink-0 text-right tabular-nums"><p className="text-sm font-semibold">{amount == null ? "원화 미확정" : formatMinor(amount, "KRW")}</p>{original.currency !== "KRW" ? <p className="mt-1 text-xs text-muted-foreground">{original.useKind === "period" && original.allocation !== "start" ? "결제 내 몫 " : "원거래 내 몫 "}{formatMinor(ownMinor(original), original.currency)}</p> : null}</div></Link></li>)}</ul> : <p className="p-12 text-center text-sm text-muted-foreground">이번 달에 반영할 소비가 없어요.</p>}<p className="px-7 pb-6 text-xs leading-6 text-muted-foreground">이용일 기준의 본인 부담액이에요. 일일 소비는 한국 오전 5시 기준으로 이용일을 구분해요. 기간형 결제는 일일 합계에서 제외하고 이곳에서 반영해요. 이용기간 배분은 시작일을 기준으로 한 달씩 세요. 매달 같은 날짜까지 이용하면 그달도 포함하고, 해당 날짜가 없는 달만 말일을 기준으로 해요. 연간 배분은 시작월부터 12개월에 반영해요. 배분 후 남는 원 단위 금액은 첫 달에 더해요.</p></section><DemoNotice /></>;
}
