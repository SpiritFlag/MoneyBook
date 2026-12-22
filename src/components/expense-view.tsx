"use client";
import { useCurrencies } from "@/lib/use-currencies";
import Image from "next/image";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Button } from "./ui/button";
import { DemoNotice, LedgerState } from "./ledger-state";
import { ExpenseForm } from "./expense-form";
import { ExpenseEventTime, separateExpenseEvents } from "./expense-event-time";
import { ExpenseReceipt } from "./expense-receipt";
import { TrashButton } from "./trash-button";
import { useBook } from "@/lib/use-operations";
import { netConsumption, cancelled, cancellationAmount, sharedRemaining, insuranceRecovered, operationLabels, installmentSchedule, installmentRefundableAmount, statementRowMatchesExpense } from "@/lib/operations";
import { dominantCategory, categories, ownMinor, consumptionMinor, hasLoanPrincipal } from "@/lib/expense";
import { bookDate, parseDateQuery } from "@/lib/date";

export function ExpenseView({ id, edit = false }: { id: string; edit?: boolean }) {
  const { currencyInfo, formatMoney, formatMinor } = useCurrencies();
  const { data: book, error, retry } = useBook();
  const query = useSearchParams();
  if (!book || (error && !edit)) return <LedgerState error={error} retry={retry} />;
  const item = book.expenses.find(entry => entry.id === id);
  if (!item) return <div className="book-sheet rounded-3xl bg-card p-10"><h1 className="text-xl font-bold">거래를 찾을 수 없어요</h1><Link className="mt-5 block text-primary" href="/">일일 내역으로</Link></div>;
  if (edit && item.loanPayment) return <div className="book-sheet rounded-3xl bg-card p-8"><p>대출에 연결된 원리금 납입이에요.</p><Link className="mt-4 block text-primary" href={`/loans/${encodeURIComponent(item.loanPayment.loanId)}?payment=${id}`}>대출 상세에서 납입 수정 →</Link></div>;
  if (edit) {
    const hasVerifiedBill = book.operations.some(op => op.kind === "statement" && op.verified && op.selected.some(rowId => statementRowMatchesExpense(rowId, item.id)));
    return <ExpenseForm key={id} date={item.useDate} existing={item} hasVerifiedBill={hasVerifiedBill} />;
  }
  const category = { ...categories[dominantCategory(item)], label: categories[item.category].label };
  const back = parseDateQuery(query.get("from")) ?? (item.useKind === "period" ? bookDate(item.paymentDate, item.time) : bookDate(item.useDate, item.useTime));
  const krw = netConsumption(item, book.operations);
  const isCancelled = cancelled(id, book.operations);
  const schedule = item.installmentMonths ? installmentSchedule(item, book.operations) : [];
  const canRecordInstallmentRefund = isCancelled && !!item.installmentMonths && installmentRefundableAmount(item, book.operations) > 0;
  const cancelledAmount = cancellationAmount(item, book.operations);
  const recovered = insuranceRecovered(id, book.operations) > 0;
  const fixedCurrency = book.gameCurrencies?.find(c => c.code === item.currency);
  const linked = book.operations.filter(o => o.sourceId === id || o.parentId === id || o.selected.includes(id)
    || (o.kind === "statement" && !o.verified && o.selected.some(rowId => statementRowMatchesExpense(rowId, id)))
    || o.allocations.some(a => a.targetId === id));
  const differentUse = separateExpenseEvents(item);
  const personal = item.shared || recovered || cancelledAmount > 0 || isCancelled || hasLoanPrincipal(item);
  return <>
    <header className="mb-6 flex items-center justify-between gap-3"><Link className="text-sm text-muted-foreground hover:text-primary" href={`/?date=${back}`}>← 일일 내역으로</Link><Button asChild variant="secondary"><Link href={`/transactions/${id}/edit`}>수정하기</Link></Button></header>
    {query.get("saved") === "1" ? <p role="status" className="mb-4 rounded-xl bg-secondary px-5 py-3 text-sm text-primary">저장했어요. 내역과 소비 합계에 반영했어요.</p> : null}
    <article className="book-sheet expense-detail overflow-hidden rounded-[2rem] bg-card">
      <header className="expense-hero">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-3"><span className="expense-category">{category.label}</span>{item.useKind === "period" ? <span className="text-xs text-muted-foreground">기간형 이용</span> : null}{item.createdVia === "mcp" && <span className="text-xs text-muted-foreground">MCP 작성</span>}</div>
          <h1 className="expense-title">{item.title}</h1>
          <p className="mt-4 text-sm leading-6 text-muted-foreground">
            {item.paymentLocal || item.useLocal ? "결제 " : ""}
            <ExpenseEventTime expense={item} event="payment">{item.paymentDate}{item.time ? ` · ${item.time}` : item.useKind === "period" ? "" : " · 시각 미확인"}</ExpenseEventTime>
          </p>
          <p aria-label="전체 결제 금액" className={`expense-total ${isCancelled ? "text-muted-foreground line-through" : "text-primary"}`}>{formatMoney(item.paidAmount, item.currency)}</p>
          {personal ? <div className="mt-4 space-y-1 text-sm"><p className="font-medium text-primary">{isCancelled ? "전액 취소 · 내 소비 0원" : `${cancelledAmount > 0 ? "부분 취소 반영 후 " : recovered ? "보험금 반영 후 " : ""}내 소비 ${krw !== null ? formatMinor(krw, "KRW") : formatMinor(consumptionMinor(item), item.currency)}`}</p>{item.shared && item.currency !== "KRW" ? <p className="text-xs text-muted-foreground">내 몫 {formatMinor(ownMinor(item), item.currency)}</p> : null}</div> : null}
          {item.currency !== "KRW" ? <p className="mt-3 text-sm text-muted-foreground">{item.krwAmount === null ? "원화 미확정 · 합계에서 분리" : `${personal ? "전체 결제 원화 " : "원화 "}${formatMoney(item.krwAmount, "KRW")}`}</p> : null}
        </div>
        <Image src={category.image} alt="" width={360} height={360} loading="eager" sizes="(max-width: 640px) 42vw, 340px" className="expense-character" />
      </header>
      <div className="expense-body">
        {item.loanPayment ? <div className="rounded-xl bg-secondary/50 p-4 text-sm leading-7"><Link className="text-primary underline" href={`/loans/${encodeURIComponent(item.loanPayment.loanId)}?payment=${id}`}>대출 상세·납입 수정 →</Link><p>상환 예정일 {item.loanPayment.dueDate ?? "미확인"} · 실제 출금일 {item.paymentDate}</p></div> : null}
        {hasLoanPrincipal(item) ? <p className="rounded-xl bg-secondary/50 p-4 text-sm leading-6">대출 원금은 소비에서 제외하고 실제 결제액은 원장에 반영해요. 이자는 대출 이외의 카테고리로 기록해 주세요.</p> : null}
        <ExpenseReceipt expense={item} />
        <section className="expense-payment" aria-label="결제와 이용 정보">
          <h2 className="text-lg font-medium">{item.assetId ? <Link className="text-primary hover:underline" href={`/assets/${item.assetId}`}>{item.paymentMethod} · 원장 보기 →</Link> : item.paymentMethod}</h2>
          <p className="mt-1 text-xs text-muted-foreground">{item.paymentKind === "card" ? "결제한 신용카드" : item.paymentKind === "debit" ? "결제한 체크카드" : "결제한 자산"}</p>
          {differentUse ? <p className="mt-5 text-sm leading-7"><span className="mr-3 text-muted-foreground">{item.useKind === "period" ? "이용기간" : "이용일"}</span>{item.useKind === "period" ? `${item.useDate} ~ ${item.useEnd}` : <ExpenseEventTime expense={item} event="use">{item.useDate}{item.useTime ? ` · ${item.useTime}` : " · 시각 미확인"}</ExpenseEventTime>}</p> : null}
          {item.valuationRate !== null ? <p className="mt-4 text-sm text-muted-foreground">{fixedCurrency ? "재화 고정 환율" : "원화 환산 기준"} · 1 {currencyInfo(item.currency).unit} = {item.valuationRate}원{!fixedCurrency && item.valuationSource && !["linked-topup", "manual", "재화 고정 환율"].includes(item.valuationSource) ? <Link className="ml-3 text-primary hover:underline" href={`/records/${item.valuationSource.split("/")[0]}`}>충전 기준 보기 →</Link> : null}</p> : null}
          <details className="mt-5 text-xs text-muted-foreground"><summary className="w-fit">소비 반영 기준</summary><p className="mt-3 leading-6">{item.useKind === "period" ? item.allocation === "annual" ? "시작월부터 12개월 배분" : item.allocation === "period-months" ? "이용 시작일 기준으로 매월 균등 배분" : "시작월 정기지출" : `${bookDate(item.useDate, item.useTime)}의 일일 소비 · 한국 05시 기준`}</p>{item.shared ? <p className="mt-2 leading-6">본인 부담액을 소비에 반영하고 전체 결제액은 원장에 기록해요.</p> : null}</details>
        </section>
        {schedule.length > 0 && <section aria-label="할부 청구 진행" className="border-t border-border/70 pt-7">
          <h2 className="text-lg font-semibold">무이자 {item.installmentMonths}개월 할부</h2>
          <p className="mt-2 text-xs text-muted-foreground">회차별 금액은 청구할인 전 원금이에요.</p>
          <ol className="mt-4 divide-y divide-border/70 text-sm">
            {schedule.map(row => <li key={row.rowId} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 py-3">
              <strong>{row.installmentNumber}회차</strong>
              <span>{({ scheduled: "청구 예정", billed: "청구 확인", paid: "납부 완료", cancelled: "출금 전 매출취소", stopped: "청구 중단" })[row.status]}</span>
              {row.statement && <Link className="text-primary hover:underline" href={`/records/${row.statement.id}`}>{row.statement.month} 명세서 →</Link>}
              {row.status !== "stopped" && <span className="ml-auto text-right font-medium tabular-nums">{row.amount === null ? "원화 미확정" : formatMinor(row.amount, "KRW")}</span>}
            </li>)}
          </ol>
        </section>}
        {item.memo ? <section className="border-t border-border/70 pt-7"><h2 className="mb-3 text-sm font-medium text-muted-foreground">메모</h2><p className="whitespace-pre-wrap break-words text-sm leading-7">{item.memo}</p></section> : null}
        <section className="border-t border-border/70 pt-7"><h2 className="mb-4 text-sm font-medium text-muted-foreground">이 거래에서 이어서</h2><div className="flex flex-wrap gap-2"><Button asChild variant="secondary"><Link href={`/records/new?kind=template&source=${id}`}>자주 쓰는 거래에 등록</Link></Button>{item.shared && !isCancelled ? <Button asChild variant="secondary"><Link href={`/records/new?kind=recovery&source=${id}`}>분담금 회수 · 잔여 {formatMinor(sharedRemaining(item, book.operations), item.currency)}</Link></Button> : null}{item.category === "medical" && !isCancelled ? <Button asChild variant="secondary"><Link href={`/records/new?kind=insurance&source=${id}`}>보험금 회수</Link></Button> : null}{item.paymentKind === "card" && (!isCancelled || canRecordInstallmentRefund) ? <Button asChild variant="secondary"><Link href={`/records/new?kind=cancel&source=${id}`}>{canRecordInstallmentRefund ? "기납부 할부금 환급 기록" : "전액·부분 취소"}</Link></Button> : null}</div>{linked.length ? <ul className="mt-5 space-y-3">{linked.map(o => <li key={o.id}><Link className="text-sm text-primary hover:underline" href={`/records/${o.id}`}>{operationLabels[o.kind]} · {o.title} →</Link></li>)}</ul> : null}</section>
        <Link className="inline-block text-sm font-medium text-primary" href={`/month?month=${(item.useKind === "once" ? bookDate(item.useDate, item.useTime) : item.useDate).slice(0, 7)}`}>이용월의 소비 살펴보기 →</Link>
      </div>
    </article><div className="mt-6"><TrashButton kind="expense" id={id} revision={item.revision} title={item.title} /></div><DemoNotice />
  </>;
}
