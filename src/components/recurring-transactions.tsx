"use client";

import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useRecurring } from "@/lib/use-recurring";
import { recurringRows, shiftMonth, validMonth } from "@/lib/recurring";
import { useCurrencies } from "@/lib/use-currencies";
import { ExpenseEventTime } from "./expense-event-time";
import { LedgerState } from "./ledger-state";
import { Button } from "./ui/button";

export function RecurringTransactions({ initialMonth }: { initialMonth: string }) {
  const [month, setMonth] = useState(initialMonth);
  const [endingId, setEndingId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ text: string; error: boolean } | null>(null);
  const { data, error, mutate } = useRecurring();
  const { formatMoney } = useCurrencies();
  const router = useRouter();
  const rows = recurringRows(data?.expenses ?? [], month, data?.ends);
  function select(next: string | null) {
    if (!next || !validMonth(next)) return;
    setFeedback(null);
    setMonth(next);
    router.replace(`/recurring?month=${next}`, { scroll: false });
  }
  async function endRecurring(seriesId: string, title: string) {
    const lastMonth = shiftMonth(month, -1);
    if (!lastMonth || endingId) return;
    if (!window.confirm(`‘${title}’의 반복을 ${lastMonth}까지로 종료할까요?\n${month}부터 반복 입력이 끝나요.`)) return;
    setEndingId(seriesId);
    setFeedback(null);
    try {
      const response = await fetch("/api/recurring", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ seriesId, month }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.message ?? "반복을 종료하지 못했어요.");
      await mutate(result, { revalidate: false });
      setFeedback({ text: `‘${title}’의 반복을 ${lastMonth}까지로 종료했어요.`, error: false });
    } catch (cause) {
      setFeedback({ text: cause instanceof Error ? cause.message : "반복을 종료하지 못했어요.", error: true });
      void mutate();
    } finally {
      setEndingId(null);
    }
  }
  return <>
    <header className="mb-7"><h1 className="text-3xl font-bold">반복 거래 관리</h1><p className="mt-3 text-sm leading-6 text-muted-foreground">매월 반복하는 기간형 결제를 결제월 기준으로 확인해요. 입력을 누르면 지난달의 상품·할인·메모까지 불러와 수정할 수 있어요.</p></header>
    <div className="mb-6 flex flex-wrap items-center gap-2"><Button variant="ghost" size="icon" aria-label="이전 달" disabled={!shiftMonth(month, -1)} onClick={() => select(shiftMonth(month, -1))}>‹</Button><label><span className="sr-only">조회 월</span><input type="month" min="1900-01" max="9999-12" className="form-control" value={month} onChange={e => select(e.target.value)} /></label><Button variant="ghost" size="icon" aria-label="다음 달" disabled={!shiftMonth(month, 1)} onClick={() => select(shiftMonth(month, 1))}>›</Button><Link href="/transactions/new" className="ml-auto text-sm font-medium text-primary">+ 지출 기록</Link></div>
    <p className="mb-4 text-sm text-muted-foreground">자동으로 거래를 추가하지 않아요. 입력 화면에서 확인하고 저장한 건만 장부에 반영돼요.</p>
    {feedback && <p role={feedback.error ? "alert" : "status"} className={`mb-4 text-sm ${feedback.error ? "text-destructive" : "text-primary"}`}>{feedback.text}</p>}
    <p className="mb-3 text-xs text-muted-foreground sm:hidden">표를 좌우로 밀면 결제액·기록 상태·관리 버튼을 볼 수 있어요.</p>
    {!data || error ? <LedgerState error={error} retry={() => { void mutate(); }} /> : !rows.length ? <section className="book-sheet rounded-3xl bg-card p-8"><p>이 달에 표시할 반복 거래가 없어요.</p><p className="mt-3 text-sm leading-6 text-muted-foreground">기존 지출을 수정하거나 새로 기록할 때 기간형 이용의 ‘매월 반복’을 체크해 주세요.</p></section> : <section aria-label="월별 반복 거래" className="book-sheet overflow-hidden rounded-3xl bg-card"><div className="overflow-x-auto"><table className="w-full min-w-[760px] text-left text-sm">
      <caption className="sr-only">{month} 결제일순 반복 거래와 기록 상태</caption>
      <thead className="border-b bg-secondary/40 text-xs text-muted-foreground">
        <tr>
          <th scope="col" aria-sort="ascending" className="px-4 py-4 font-medium">결제일</th>
          {["거래명", "이용기간", "결제액", "결제수단", "기록 상태", "관리"].map(label => <th scope="col" key={label} className="px-4 py-4 font-medium">{label}</th>)}
        </tr>
      </thead>
      <tbody>{rows.map(row => {
        const recorded = row.current[0];
        const shown = recorded ?? row.previous ?? row.latest;
        return (
          <tr key={row.id} className={`border-b border-border/60 last:border-0${recorded ? " bg-muted" : ""}`}>
            <td className="px-4 py-5 tabular-nums">
              {recorded?.paymentLocal ? <span className="block min-w-36 text-xs leading-5"><ExpenseEventTime expense={recorded} event="payment">{row.paymentDate}</ExpenseEventTime></span> : row.paymentDate ? <time className="whitespace-nowrap" dateTime={row.paymentDate}>{row.paymentDate}</time> : "—"}
              {!recorded && row.previous && <span className="block text-xs text-muted-foreground">초안 기준</span>}
            </td>
            <th scope="row" className="px-4 py-5 font-medium">
              <Link href={`/transactions/${shown.id}`} className="text-primary underline-offset-4 hover:underline">{shown.title}</Link>
              {!recorded && <p className="mt-1 text-xs font-normal text-muted-foreground">{row.previous ? "지난달 내역" : `${shown.paymentDate} 내역`}</p>}
            </th>
            <td className="px-4 py-5 text-xs whitespace-nowrap">{shown.useDate}<br />~ {shown.useEnd}</td>
            <td className="px-4 py-5 whitespace-nowrap tabular-nums">{formatMoney(shown.paidAmount, shown.currency)}</td>
            <td className="px-4 py-5">{shown.paymentMethod}</td>
            <td className="px-4 py-5 whitespace-nowrap">
              {recorded ? <><span aria-hidden="true">✓ </span>입력 완료{row.current.length > 1 && ` (${row.current.length}건)`}</> : "미기록"}
            </td>
            <td className="px-4 py-5 whitespace-nowrap">
              {recorded ? <Link className="font-medium text-primary" href={`/transactions/${recorded.id}/edit`}>수정</Link> : <div className="flex items-center gap-4">
                {row.previous ? <Link className="font-medium text-primary" href={`/transactions/new?recurring=${encodeURIComponent(row.previous.id)}&month=${month}`}>입력</Link>
                  : <span className="text-xs text-muted-foreground">지난달 내역 없음</span>}
                <button type="button" disabled={endingId !== null} onClick={() => void endRecurring(row.id, shown.title)} className="min-h-9 text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline disabled:opacity-50">
                  {endingId === row.id ? "종료 중…" : "반복 종료"}
                </button>
              </div>}
            </td>
          </tr>
        );
      })}</tbody>
    </table></div></section>}
    <p className="mt-4 text-xs leading-6 text-muted-foreground">‘초안 기준’ 결제일은 지난달 결제일을 한 달 옮긴 날짜예요. 미기록 행의 이용기간과 금액은 이전 기록이며, 입력할 때 수정할 수 있어요.</p>
  </>;
}
