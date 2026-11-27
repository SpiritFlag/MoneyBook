"use client";
import { ChevronDown } from "lucide-react";
import { availableForEntry } from "@/lib/entry-assets";
import { useCurrencies } from "@/lib/use-currencies";
import { FundingSource } from "./funding-source";
import { TimeInput } from "./time-input";
import { InsuranceExclusions } from "./insurance-exclusions";
import { Field } from "./form-fields";
import { Button } from "./ui/button";

import { rateUnits, valueInWon, signedMinor } from "@/lib/asset";
import {
  newRow,
  transferDiscounts,
  transferDiscountTotal,
  transferOrderWarning,
  statementRows,
  statementDiscount,
  statementTotal,
  statementCancellationTotal,
  statementWithdrawalAmount,
  sharedRemaining,
  tollPaymentTargets,
  insuranceRecovered,
  combineInsuranceAllocations,
  type OperationInput,
  type BookData,
} from "@/lib/operations";
import { ownKrw, toMinor } from "@/lib/expense";
export type EditorProps = {
  value: OperationInput;
  change: (next: OperationInput) => void;
  book: BookData;
  id?: string;
};
export function AssetSelect({
  label,
  value,
  onChange,
  book,
  currency,
  kind,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  book: BookData;
  currency?: string;
  kind?: string;
}) {
  const { currencyInfo } = useCurrencies();
  return (
    <Field label={label}>
      <select
        className="form-control"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        <option value="">자산 선택</option>
        {book.assets
          .filter(
            (a) =>
              availableForEntry(a, value) &&
              (!currency || a.currency === currency) &&
              (!kind || a.kind === kind),
          )
          .map((a) => (
            <option key={a.id} value={a.id} disabled={a.hidden}>
              {a.name} · {currencyInfo(a.currency).unit}{a.hidden ? " · 숨김" : ""}
            </option>
          ))}
      </select>
    </Field>
  );
}
export function MoneyField({
  label,
  value,
  onChange,
  hint,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  hint?: string;
}) {
  return (
    <Field label={label} hint={hint}>
      <input
        className="form-control"
        inputMode="decimal"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </Field>
  );
}
export function DateTimeFields({
  date,
  time,
  onDate,
  onTime,
}: {
  date: string;
  time: string | null;
  onDate: (v: string) => void;
  onTime: (v: string | null) => void;
}) {
  return (
    <>
      <Field label="날짜">
        <input
          type="date"
          className="form-control"
          value={date}
          min="1900-01-01"
          max="9999-12-31"
          onChange={(e) => onDate(e.target.value)}
        />
      </Field>
      <Field label="시각 (선택)">
        <TimeInput value={time} onChange={onTime} />
      </Field>
    </>
  );
}
export function TransferEditor({ value, change, book }: EditorProps) {
  const { currencyInfo, formatMinor } = useCurrencies();
  return (
    <div className="space-y-5">
      {transferOrderWarning(value) ? <p role="status" className="rounded-xl bg-amber-50 p-4 text-sm text-amber-900">단계 번호와 날짜·시각 순서가 달라요. 자산 원장은 실제 날짜·시각순으로 계산하니 각 단계 날짜를 확인해 주세요.</p> : null}
      {value.rows.map((row, index) => {
        const from = book.assets.find((a) => a.id === row.fromId),
          to = book.assets.find((a) => a.id === row.toId);
        const patch = (next: Partial<typeof row>) =>
          change({
            ...value,
            rows: value.rows.map((r, i) =>
              i === index ? { ...r, ...next } : r,
            ),
          });
        const amount = to ? toMinor(row.received, to.currency) : null;
        const discounts = transferDiscounts(row);
        const sourceCurrency = row.cardId !== undefined ? "KRW" : from?.currency ?? "KRW";
        const changeDiscounts = (next: typeof discounts) => patch({ discounts: next, discount: "0" });
        const won =
          amount !== null && to && row.rate && rateUnits(row.rate) !== null
            ? valueInWon(amount, to.currency, row.rate)
            : null;
        return (
          <div key={row.id} className="rounded-2xl bg-background/70 p-5">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="font-semibold">이동 {index + 1}</h3>
              <Button
                variant="ghost"
                size="sm"
                type="button"
                onClick={() =>
                  change({
                    ...value,
                    rows: value.rows.filter((r) => r.id !== row.id),
                  })
                }
              >
                단계 삭제
              </Button>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={`단계 ${index + 1} 이름`}>
                <input lang="ko" inputMode="text"
                  className="form-control"
                  value={row.name}
                  onChange={(e) => patch({ name: e.target.value })}
                  placeholder="예: 생활비 이체, 재화 충전"
                />
              </Field>
              <div />
              <FundingSource value={row} change={patch} assets={book.assets} cards={book.cards ?? []} suffix={` ${index + 1}`} />
              <AssetSelect
                label={`도착 자산 ${index + 1}`}
                value={row.toId}
                onChange={(toId) => patch({ toId, rate: book.gameCurrencies?.find(c => c.code === book.assets.find(a => a.id === toId)?.currency)?.fixedRate ?? "" })}
                book={book}
              />
              <MoneyField
                label={row.debitCardId !== undefined ? `체크카드 승인액 ${index + 1} · ${from ? currencyInfo(from.currency).unit : "출금 단위"}` : row.cardId !== undefined ? `카드 승인액 ${index + 1} · KRW` : `실제 출금액 ${index + 1} · ${from ? currencyInfo(from.currency).unit : "출발 단위"}`}
                value={row.amount}
                onChange={(amount) => patch({ amount })}
              />
              <MoneyField
                label={`최종 수령량 ${index + 1} · ${to ? currencyInfo(to.currency).unit : "도착 단위"}`}
                value={row.received}
                onChange={(received) => patch({ received })}
              />
              <DateTimeFields
                date={row.date}
                time={row.time}
                onDate={(date) => patch({ date })}
                onTime={(time) => patch({ time })}
              />
            </div>
            <details
              className="mt-5"
              open={row.baseAmount !== "" || row.baseReceived !== "" || discounts.length > 0}
            >
              <summary className="text-sm font-medium text-primary">
                환전·충전의 할인, 보너스, 평가 기준
              </summary>
              <div className="mt-4 grid gap-4 sm:grid-cols-2">
                <MoneyField
                  label="기준 교환 금액"
                  value={row.baseAmount}
                  onChange={(baseAmount) => patch({ baseAmount })}
                />
                <div />
                <fieldset className="min-w-0 space-y-3 sm:col-span-2">
                  <legend className="mb-3 text-sm font-medium">포인트·쿠폰 할인 · {currencyInfo(sourceCurrency).unit}</legend>
                  {discounts.map((discount, di) => (
                    <div key={discount.id} className="grid min-w-0 gap-3 rounded-xl bg-background/70 p-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-end">
                      <Field label={`이동 ${index + 1} 할인 ${di + 1} 이름`}>
                        <input lang="ko" inputMode="text" className="form-control" maxLength={120} required value={discount.name}
                          placeholder="예: 삼성전자 포인트"
                          onChange={e => changeDiscounts(discounts.map((d, i) => i === di ? { ...d, name: e.target.value } : d))} />
                      </Field>
                      <MoneyField label={`이동 ${index + 1} 할인 ${di + 1} 금액 · ${currencyInfo(sourceCurrency).unit}`} value={discount.amount}
                        onChange={amount => changeDiscounts(discounts.map((d, i) => i === di ? { ...d, amount } : d))} />
                      <Button type="button" variant="ghost" size="sm" aria-label={`이동 ${index + 1} 할인 ${di + 1} 삭제`}
                        onClick={() => changeDiscounts(discounts.filter((_, i) => i !== di))}>삭제</Button>
                    </div>
                  ))}
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <Button type="button" variant="secondary" size="sm" disabled={discounts.length >= 30}
                      onClick={() => changeDiscounts([...discounts, { id: crypto.randomUUID(), name: "", amount: "" }])}>할인 추가</Button>
                    <p className="text-sm font-medium text-primary">할인 합계 {formatMinor(transferDiscountTotal(row, sourceCurrency), sourceCurrency)}</p>
                  </div>
                </fieldset>
                <MoneyField
                  label="기본 수령량"
                  value={row.baseReceived}
                  onChange={(baseReceived) => patch({ baseReceived })}
                />
                <MoneyField
                  label="보너스 수령량"
                  value={row.bonus}
                  onChange={(bonus) => patch({ bonus })}
                />
                <MoneyField
                  label="평가 환율 · 도착 1단위당 원"
                  value={row.rate}
                  onChange={(rate) => patch({ rate })}
                  hint="출발 금액이 원화가 아니면 확인한 원화 평가 환율을 직접 입력하세요."
                />
                <Button
                  type="button"
                  variant="secondary"
                  disabled={
                    (!row.cardId && from?.currency !== "KRW") || !(Number(row.baseReceived) > 0)
                  }
                  onClick={() =>
                    patch({
                      rate: (Number(row.baseAmount) / Number(row.baseReceived))
                        .toFixed(8)
                        .replace(/\.?0+$/, ""),
                    })
                  }
                >
                  기준 금액 ÷ 기본 수령량 적용
                </Button>
              </div>
              <p className="mt-3 text-xs leading-6 text-muted-foreground">
                할인은 기준 금액에서, 보너스는 기본 수령량에 반영해요. 실제 지급
                단가를 평가 환율로 자동 대체하지 않아요.
              </p>
              {won !== null ? (
                <p className="mt-3 text-sm text-primary">
                  최종 수령량의 평가액 {formatMinor(won, "KRW")}
                </p>
              ) : null}
            </details>
          </div>
        );
      })}
      <Button
        type="button"
        variant="secondary"
        onClick={() =>
          change({
            ...value,
            rows: [...value.rows, newRow(value.rows.at(-1)?.date ?? value.date, crypto.randomUUID())],
          })
        }
      >
        이동 단계 추가
      </Button>
      <p className="text-xs leading-6 text-muted-foreground">
        분기·합류도 단계별 자산을 선택해 기록해요. 단계 금액을 서로 다른
        통화끼리 합치지 않으며, 이동은 소비·수입에 더하지 않아요.
      </p>
    </div>
  );
}
export function JourneyEditor({ value, change, book }: EditorProps) {
  const { formatMinor } = useCurrencies();
  const transit = value.kind === "transit";
  const sum = value.rows.reduce(
    (s, r) => s + (toMinor(r.amount, "KRW") ?? 0),
    0,
  );
  return (
    <div className="space-y-5">
      {transit ? (
        <AssetSelect
          label="선불교통카드 자산"
          value={value.assetId}
          onChange={(assetId) => change({ ...value, assetId })}
          currency="KRW"
          kind="stored"
          book={book}
        />
      ) : null}
      {value.rows.map((row, index) => {
        const patch = (next: Partial<typeof row>) =>
          change({
            ...value,
            rows: value.rows.map((r, i) =>
              i === index ? { ...r, ...next } : r,
            ),
          });
        return (
          <div key={row.id} className="rounded-2xl bg-background/70 p-5">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-sm font-semibold">
                {transit ? "여정 사건" : "기관별 청구"} {index + 1}
              </h3>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() =>
                  change({
                    ...value,
                    rows: value.rows.filter((r) => r.id !== row.id),
                  })
                }
              >
                행 삭제
              </Button>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field
                label={
                  transit ? `정류장·역 ${index + 1}` : `기관명 ${index + 1}`
                }
              >
                <input lang="ko" inputMode="text"
                  className="form-control"
                  value={row.name}
                  onChange={(e) => patch({ name: e.target.value })}
                />
              </Field>
              {transit ? (
                <>
                  <Field label="승하차·환승">
                    <select
                      className="form-control"
                      value={row.action}
                      onChange={(e) =>
                        patch({ action: e.target.value as typeof row.action })
                      }
                    >
                      <option value="board">승차</option>
                      <option value="alight">하차</option>
                      <option value="transfer">환승</option>
                    </select>
                  </Field>
                  <Field label="노선·구간">
                    <input lang="ko" inputMode="text"
                      className="form-control"
                      value={row.route}
                      onChange={(e) => patch({ route: e.target.value })}
                    />
                  </Field>
                  <Field label="승하차 시각 (선택)">
                    <TimeInput value={row.time} onChange={time => patch({ time })} />
                  </Field>
                </>
              ) : null}
              <MoneyField
                label={`운임 ${index + 1} · 원`}
                value={row.amount}
                onChange={(amount) => patch({ amount })}
                hint={
                  transit
                    ? "하차·환승 시 실제 차감액. 0원도 사건으로 남겨요."
                    : "기관별 미정산액으로 기록해요."
                }
              />
            </div>
          </div>
        );
      })}
      <Button
        type="button"
        variant="secondary"
        onClick={() =>
          change({
            ...value,
            rows: [...value.rows, newRow(value.date, crypto.randomUUID())],
          })
        }
      >
        {transit ? "승하차·환승 추가" : "기관 추가"}
      </Button>
      <div className="rounded-xl bg-secondary/50 p-4 text-sm">
        세부 합계 {formatMinor(sum, "KRW")} · 총액과 차이{" "}
        {formatMinor((toMinor(value.amount, "KRW") ?? 0) - sum, "KRW")}
        <Button
          className="ml-3"
          size="sm"
          variant="ghost"
          type="button"
          onClick={() => change({ ...value, amount: String(sum) })}
        >
          세부 합계를 총액에 적용
        </Button>
      </div>
    </div>
  );
}
function TollPaymentEditor({ value, change, book, id }: EditorProps) {
  const { formatMinor, formatMoney } = useCurrencies();
  const targets = tollPaymentTargets(book.operations, id);
  const sum = value.allocations.reduce((total, a) => total + (toMinor(a.amount, "KRW") ?? 0), 0);
  return <fieldset className="space-y-3">
    <legend className="mb-2 text-lg font-semibold">출금된 하이패스 이용 선택</legend>
    <p className="text-sm leading-6 text-muted-foreground">미정산 건만 표시해요. 출금된 건을 체크하면 금액과 출금 합계가 자동으로 반영돼요.</p>
    {targets.length ? targets.map(target => {
      const selected = value.allocations.find(a => a.targetId === target.id);
      return <label key={target.id} className="flex cursor-pointer items-start gap-3 rounded-2xl bg-background/70 p-4 has-[:checked]:bg-secondary/60">
        <input type="checkbox" className="mt-1 shrink-0" checked={!!selected} onChange={event => {
          const allocations = event.target.checked
            ? [...value.allocations.filter(a => a.targetId !== target.id), { targetId: target.id, itemId: "", amount: String(target.remaining), deductible: "0" }]
            : value.allocations.filter(a => a.targetId !== target.id);
          change({ ...value, allocations, amount: String(allocations.reduce((total, a) => total + (toMinor(a.amount, "KRW") ?? 0), 0)) });
        }} />
        <span className="min-w-0 flex-1 break-words text-sm leading-6">{target.title}</span>
        <span className="shrink-0 text-right text-sm font-semibold tabular-nums">{selected ? formatMoney(selected.amount, "KRW") : formatMinor(target.remaining, "KRW")}</span>
      </label>;
    }) : <p className="rounded-2xl bg-background/70 p-5 text-sm text-muted-foreground">정산할 하이패스 이용이 없어요.</p>}
    <p aria-live="polite" className="rounded-xl bg-secondary/50 p-4 text-sm font-medium">선택 {value.allocations.length}건 · 출금 합계 {formatMinor(sum, "KRW")}</p>
  </fieldset>;
}

export function AllocationEditor({ value, change, book, id }: EditorProps) {
  const { currencyInfo, formatMinor } = useCurrencies();
  if (value.kind === "toll-payment") return <TollPaymentEditor value={value} change={change} book={book} id={id} />;
  const insurance = value.kind === "insurance";
  const combined = insurance ? combineInsuranceAllocations(value.allocations, book.expenses) : value.allocations;
  const targets = book.expenses
        .filter((e) =>
          insurance
            ? e.category === "medical" && ownKrw(e) !== null
            : e.shared && e.currency === value.currency,
        )
        .map((e) => ({
          id: e.id,
          title: `${e.paymentDate}${e.time ? ` ${e.time}` : " · 시각 미확인"} · ${e.title}${e.useKind === "period" ? ` · 이용 ${e.useDate} ~ ${e.useEnd}` : e.useDate !== e.paymentDate ? ` · 이용 ${e.useDate}${e.useTime ? ` ${e.useTime}` : ""}` : ""}`,
          remaining: insurance
            ? (ownKrw(e) ?? 0) -
              insuranceRecovered(
                e.id,
                book.operations.filter((o) => o.id !== id),
              )
            : sharedRemaining(e, book.operations, id),
          currency: insurance ? ("KRW" as const) : e.currency,
        }));
  const sum = value.allocations.reduce(
    (s, a) => s + (toMinor(a.amount, value.currency) ?? 0),
    0,
  );
  return (
    <div className="space-y-4">
      <p className="text-sm leading-6 text-muted-foreground">
        {insurance
          ? "의료비 거래를 선택하고 보험 비해당 항목만 추가하세요. 귀속액·자기부담금은 보험사 지급명세대로 직접 입력하며 제외 항목으로 자동 계산하지 않아요."
          : "입금 한 건에 여러 원지출을 연결할 수 있어요. 회수해도 원래 본인 소비는 유지돼요."}
      </p>
      {insurance && combined.length < value.allocations.length ? <div className="rounded-xl bg-secondary/40 p-4"><Button type="button" variant="secondary" size="sm" onClick={() => change({ ...value, allocations: combined })}>상품별 배분을 거래별로 합치기</Button><p className="mt-2 text-xs leading-6 text-muted-foreground">같은 의료비의 귀속액·자기부담금을 합치고, 지정하지 않았던 상품은 비해당으로 표시해요. 저장 전 입력에만 적용해요.</p></div> : null}
      {value.allocations.map((allocation, index) => {
        const patch = (next: Partial<typeof allocation>) =>
          change({
            ...value,
            allocations: value.allocations.map((a, i) =>
              i === index ? { ...a, ...next } : a,
            ),
          });
        const e = book.expenses.find((e) => e.id === allocation.targetId);
        return (
          <div key={index} className="rounded-2xl bg-background/70 p-5">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={`정산 항목 ${index + 1}`}>
                <select
                  className="form-control"
                  value={allocation.targetId}
                  onChange={(event) =>
                    patch({ targetId: event.target.value, itemId: "", excludedItemIds: [] })
                  }
                >
                  <option value="">원거래 선택</option>
                  {targets.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.title} · 잔여 {formatMinor(t.remaining, t.currency)}
                    </option>
                  ))}
                </select>
              </Field>
              <MoneyField
                label={`귀속액 ${index + 1} · ${currencyInfo(value.currency).unit}`}
                value={allocation.amount}
                onChange={(amount) => patch({ amount })}
              />
              {insurance ? (
                <>
                  <InsuranceExclusions expense={e} allocation={allocation} patch={patch} />
                  <MoneyField
                    label="자기부담금 · 원"
                    value={allocation.deductible}
                    onChange={(deductible) => patch({ deductible })}
                  />
                </>
              ) : null}
            </div>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="mt-3"
              onClick={() =>
                change({
                  ...value,
                  allocations: value.allocations.filter((_, i) => i !== index),
                })
              }
            >
              항목 제거
            </Button>
          </div>
        );
      })}
      <Button
        type="button"
        variant="secondary"
        onClick={() =>
          change({
            ...value,
            allocations: [
              ...value.allocations,
              { targetId: "", itemId: "", amount: "0", deductible: "0" },
            ],
          })
        }
      >
        정산 항목 추가
      </Button>
      <p className="rounded-xl bg-secondary/50 p-4 text-sm">
        귀속액 합계 {formatMinor(sum, value.currency)} · 실제 금액과 차이{" "}
        {formatMinor(
          (toMinor(value.amount, value.currency) ?? 0) - sum,
          value.currency,
        )}
      </p>
      {!insurance ? <section className="space-y-3 rounded-xl bg-secondary/40 p-4 text-sm">
        <label className="flex items-start gap-2"><input type="checkbox" className="mt-1" checked={value.recoverySurplusAsIncome ?? false} onChange={event => change({ ...value, recoverySurplusAsIncome: event.target.checked })} /><span>잔돈은 됐다고 받은 차액을 기타 수입으로 기록</span></label>
        <p className="text-xs leading-6 text-muted-foreground">상대가 더 준 금액을 받기로 한 경우에만 선택하세요. 분담금은 원래 귀속액만 정산하고, 실제 수령액은 입금 자산에 한 번만 반영해요.</p>
        {value.recoverySurplusAsIncome ? <p aria-live="polite">분담금 회수 {formatMinor(sum, value.currency)} · 기타 수입 {formatMinor(Math.max(0, (toMinor(value.amount, value.currency) ?? 0) - sum), value.currency)} · 실제 수령 {formatMinor(toMinor(value.amount, value.currency) ?? 0, value.currency)}</p> : null}
      </section> : null}
    </div>
  );
}
export function PaymentEditor({ value, change, book, defaultAmount = value.amount }: EditorProps & { defaultAmount?: string }) {
  return (
    <div className="space-y-4">
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={value.payment !== null}
          onChange={(e) =>
            change({
              ...value,
              payment: e.target.checked
                ? {
                    assetId: "",
                    date: value.date,
                    time: null,
                    amount: defaultAmount,
                  }
                : null,
            })
          }
        />
        {value.kind === "statement"
          ? "실제 카드대금 출금을 확인했어요"
          : "실제 계좌 환급을 확인했어요"}
      </label>
      {value.payment ? (
        <div className="grid gap-4 rounded-2xl bg-background/70 p-5 sm:grid-cols-2">
          <AssetSelect
            label={value.kind === "statement" ? "납부 계좌" : "환급 계좌"}
            value={value.payment.assetId}
            onChange={(assetId) =>
              change({ ...value, payment: { ...value.payment!, assetId } })
            }
            book={book}
            currency="KRW"
            kind="account"
          />
          <MoneyField
            label={value.kind === "statement" ? "실제 출금액 · 원" : "실제 입출금액 · 원"}
            value={value.payment.amount}
            onChange={(amount) =>
              change({ ...value, payment: { ...value.payment!, amount } })
            }
          />
          <DateTimeFields
            date={value.payment.date}
            time={value.payment.time}
            onDate={(date) =>
              change({ ...value, payment: { ...value.payment!, date } })
            }
            onTime={(time) =>
              change({ ...value, payment: { ...value.payment!, time } })
            }
          />
        </div>
      ) : null}
    </div>
  );
}
export function StatementEditor({ value, change, book, id }: EditorProps) {
  const { formatMinor } = useCurrencies();
  const rows = statementRows(value, book, id);
  const rowIds = new Set(rows.map(row => row.id));
  const saved = book.operations.find(op => op.id === id && op.verified && op.card === value.card && op.month === value.month);
  for (const rowId of saved?.deferred ?? []) rowIds.add(rowId);
  const referenced = new Set([
    ...value.selected, ...value.deferred, ...(value.preWithdrawalCancelled ?? []),
    ...(value.billingDiscounts ?? []).map(d => d.rowId),
    ...(value.installmentAmounts ?? []).map(a => a.rowId),
  ]);
  const unavailable = new Set([...referenced].filter(rowId => !rowIds.has(rowId)));
  for (const row of rows) {
    if (row.amount === null && row.suggestedAmount == null && value.selected.includes(row.id)) unavailable.add(row.id);
  }
  const sum = statementTotal(value, rows);
  const statementAmount = signedMinor(value.amount, "KRW");
  const cancellations = value.preWithdrawalCancelled ?? [];
  const cancellationTotal = statementCancellationTotal(value, rows);
  const withdrawalAmount = statementWithdrawalAmount(value, rows);
  const actualAmount = value.payment && toMinor(value.payment.amount, "KRW");
  const cards = [
    ...new Set(
      [...(book.cards ?? []).filter(c => c.kind !== "debit").map(c => c.name), ...book.expenses
        .filter((e) => e.paymentKind === "card")
        .map((e) => e.paymentMethod), ...(value.card ? [value.card] : [])],
    ),
  ];
  return (
    <div className="space-y-5">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="카드 이름">
          <select
            className="form-control"
            value={value.card}
            onChange={(e) =>
              change({
                ...value,
                card: e.target.value,
                selected: [],
                deferred: [],
                billingDiscounts: [],
                installmentAmounts: [],
                preWithdrawalCancelled: [],
                verified: false,
                payment: null,
              })
            }
          >
            <option value="">신용카드 선택</option>
            {cards.map((card) => (
              <option key={card} value={card}>{card}</option>
            ))}
          </select>
        </Field>
        <Field label="명세서 월">
          <input
            className="form-control"
            type="month"
            value={value.month}
            onChange={(e) =>
              change({ ...value, month: e.target.value, verified: false })
            }
          />
        </Field>
        <Field label="이용기간 시작">
          <input
            type="date"
            className="form-control"
            value={value.start}
            onChange={(e) =>
              change({ ...value, start: e.target.value, verified: false })
            }
          />
        </Field>
        <Field label="이용기간 끝">
          <input
            type="date"
            className="form-control"
            value={value.end}
            onChange={(e) =>
              change({ ...value, end: e.target.value, verified: false })
            }
          />
        </Field>
        <MoneyField
          label="연회비 · 원"
          value={value.fee}
          onChange={(fee) => change({ ...value, fee, verified: false })}
        />
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={value.feeChecked}
            onChange={(e) =>
              change({
                ...value,
                feeChecked: e.target.checked,
                verified: false,
              })
            }
          />
          연회비 개별 대조 완료
        </label>
      </div>
      <div className="@container space-y-3">
        {unavailable.size ? <div className="rounded-xl bg-secondary/50 p-4 text-sm" role="status">
          현재 명세서에서 대조할 수 없는 항목 {unavailable.size}건이 있어요.
          <Button type="button" variant="outline" className="ml-2" onClick={() => change({ ...value,
            selected: value.selected.filter(rowId => !unavailable.has(rowId)),
            deferred: value.deferred.filter(rowId => !unavailable.has(rowId)),
            preWithdrawalCancelled: cancellations.filter(rowId => !unavailable.has(rowId)),
            billingDiscounts: value.billingDiscounts?.filter(d => !unavailable.has(d.rowId)),
            installmentAmounts: value.installmentAmounts?.filter(a => !unavailable.has(a.rowId)), verified: false,
          })}>대조 대상에서 제거</Button>
        </div> : null}
        {rows.map(row => {
          const deferred = value.deferred.includes(row.id);
          const discount = statementDiscount(value, row.id);
          const cancelled = cancellations.includes(row.id);
          const installmentLabel = row.installmentNumber ? `${row.installmentNumber}/${row.installmentMonths}회차` : "";
          const installmentAmounts = value.installmentAmounts ?? [];
          const billedPrincipal = installmentAmounts.find(a => a.rowId === row.id)?.amount;
          return (
            <div
              key={row.id}
              className="relative rounded-xl border border-border bg-card"
            >
              <label className="flex items-start gap-3 px-3 py-3 text-foreground @2xl:items-center @2xl:pr-24 @2xl:pl-4">
                <input
                  type="checkbox"
                  className="mt-1 size-5 shrink-0 accent-primary @2xl:mt-0"
                  checked={value.selected.includes(row.id)}
                  disabled={row.amount === null}
                  onChange={(e) =>
                    change({
                      ...value,
                      selected: e.target.checked
                        ? [...value.selected, row.id]
                        : value.selected.filter((id) => id !== row.id),
                      deferred: value.deferred.filter((id) => id !== row.id),
                      preWithdrawalCancelled: cancellations.filter(id => id !== row.id),
                      installmentAmounts: e.target.checked ? installmentAmounts : installmentAmounts.filter(a => a.rowId !== row.id),
                      verified: false,
                    })
                  }
                />
                <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-3 gap-y-1 @2xl:grid @2xl:grid-cols-[minmax(0,1fr)_8rem_minmax(12rem,0.85fr)] @2xl:items-center">
                  <span className="w-full min-w-0 pr-16 @2xl:w-auto @2xl:pr-0">
                    <strong className="block text-xl leading-snug [overflow-wrap:anywhere]">{row.title}{installmentLabel && <span className="ml-2 inline-block text-base font-bold text-primary">{installmentLabel}</span>}</strong>
                    {installmentLabel && row.approvedAmount != null && <span className="block text-sm text-muted-foreground tabular-nums">총 승인 {formatMinor(row.approvedAmount, "KRW")}</span>}
                    {(row.carried || deferred || discount > 0 || cancelled) && (
                      <span className="flex flex-wrap gap-x-3 text-sm text-muted-foreground">
                        {row.carried && <span>이전 청구 미확인</span>}
                        {deferred && <span>이번 청구 이월</span>}
                        {discount > 0 && <span>할인 입력 {formatMinor(discount, "KRW")}</span>}
                        {cancelled && <span className="font-semibold text-primary">출금 전 매출취소</span>}
                      </span>
                    )}
                  </span>
                  <time dateTime={row.date} className="text-lg font-bold whitespace-nowrap tabular-nums">{row.date}</time>
                  <span className="ml-auto flex max-w-full flex-wrap items-baseline justify-end gap-x-2 @2xl:ml-0 @2xl:justify-self-end">
                    {row.amount === null ? <>
                      <strong className="text-lg">{billedPrincipal ? "회차 금액 확인" : "원화 미확정"}</strong>
                      <span className="text-sm text-muted-foreground">검산 제외</span>
                    </> : <>
                      {row.amount !== 0 && <span className="text-sm font-medium">{installmentLabel ? "이번 회차" : row.amount < 0 ? "취소" : "승인"}</span>}
                      <strong className="text-2xl leading-tight tabular-nums [overflow-wrap:anywhere]">{formatMinor(row.amount, "KRW")}</strong>
                    </>}
                  </span>
                </span>
              </label>
              <details className="group">
                <summary aria-label={`${row.title} ${row.date} 상세`} className="absolute top-2 right-2 inline-flex min-h-9 cursor-pointer list-none items-center gap-1 rounded-lg px-2 text-sm font-semibold text-primary hover:bg-secondary focus-visible:outline-primary [&::-webkit-details-marker]:hidden">
                  상세 <ChevronDown size={16} aria-hidden="true" className="group-open:rotate-180" />
                </summary>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-b-xl border-t border-border bg-background/45 px-3 py-2 text-sm @2xl:px-4">
                  {installmentLabel && row.suggestedAmount != null && (
                    row.installmentNumber === row.installmentMonths
                      ? <p className="tabular-nums">마지막 회차 · 잔여 원금 {formatMinor(row.suggestedAmount, "KRW")}</p>
                      : <label className="inline-flex flex-wrap items-center gap-2">
                        <span>이번 회차 원금 · 원</span>
                        <input className="h-9 w-28 rounded-lg border border-input bg-card px-2 text-right text-sm tabular-nums"
                          aria-label={`${row.title} ${installmentLabel} 청구 원금 · 원`} inputMode="numeric" maxLength={20}
                          value={billedPrincipal ?? ""} placeholder={String(row.suggestedAmount)}
                          onChange={e => {
                            const amount = e.target.value;
                            const amounts = installmentAmounts.filter(a => a.rowId !== row.id);
                            if (amount) amounts.push({ rowId: row.id, amount });
                            change({ ...value, installmentAmounts: amounts, verified: false,
                              selected: amount && !value.selected.includes(row.id) ? [...value.selected, row.id] : value.selected,
                              deferred: amount ? value.deferred.filter(id => id !== row.id) : value.deferred,
                            });
                          }} />
                        <span className="text-muted-foreground">균등 배분 {formatMinor(row.suggestedAmount, "KRW")}</span>
                      </label>
                  )}
                  {row.amount !== null && row.amount > 0 ? <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
                    <label className="inline-flex items-center gap-2"><span>청구할인 · 원</span>
                      <input className="h-9 w-24 rounded-lg border border-input bg-card px-2 text-right text-sm tabular-nums" aria-label={`${row.title} 청구할인 · 원`} inputMode="numeric" maxLength={20} placeholder="0"
                        value={value.billingDiscounts?.find(d => d.rowId === row.id)?.amount ?? ""}
                        onChange={e => change({ ...value,
                          billingDiscounts: [
                            ...(value.billingDiscounts ?? []).filter(d => d.rowId !== row.id),
                            ...(e.target.value ? [{ rowId: row.id, amount: e.target.value }] : []),
                          ], verified: false,
                        })} />
                    </label>
                    <p className="text-muted-foreground tabular-nums">청구 {formatMinor(row.amount - discount, "KRW")}</p>
                  </div> : null}
                  {(row.canCancelBeforeWithdrawal || cancelled) && (
                    <label className="inline-flex min-h-9 cursor-pointer items-center gap-2 font-medium">
                      <input type="checkbox" className="size-4 accent-primary"
                        aria-label={installmentLabel ? `${row.title} ${installmentLabel} 출금 전 매출취소 · 할부 전체 취소` : `${row.title} 출금 전 매출취소`}
                        checked={cancelled}
                        onChange={event => {
                          const checked = event.target.checked;
                          change({ ...value,
                            selected: checked && !value.selected.includes(row.id) ? [...value.selected, row.id] : value.selected,
                            deferred: value.deferred.filter(id => id !== row.id),
                            preWithdrawalCancelled: checked ? [...cancellations, row.id] : cancellations.filter(id => id !== row.id),
                            verified: false,
                          });
                        }}
                      />
                      {installmentLabel ? "할부 전체 취소 · 이번 회차 출금 전" : "출금 전 매출취소"}
                    </label>
                  )}
                  <div className="ml-auto flex flex-wrap items-center gap-2">
                    <a className="font-medium text-primary underline-offset-2 hover:underline" href={row.href}>원거래 보기</a>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() =>
                        change({
                          ...value,
                          deferred: deferred
                            ? value.deferred.filter((id) => id !== row.id)
                            : [...value.deferred, row.id],
                          selected: value.selected.filter((id) => id !== row.id),
                          preWithdrawalCancelled: cancellations.filter(id => id !== row.id),
                          installmentAmounts: installmentAmounts.filter(a => a.rowId !== row.id),
                          verified: false,
                        })
                      }
                    >
                      {deferred
                        ? "이월 취소"
                        : "이번 청구에 없음 → 이월"}
                    </Button>
                  </div>
                  {installmentLabel && cancelled && <p className="w-full text-primary">검산을 완료하면 이번 회차의 할인 후 금액을 출금 예정액에서 빼고 남은 회차의 청구를 중단해요. 이미 납부한 회차의 환급은 실제 내역에 따라 기록해요.</p>}
                </div>
              </details>
            </div>
          );
        })}
      </div>
      <div className="space-y-2 rounded-xl bg-secondary/50 p-4 text-sm tabular-nums" aria-live="polite">
        <p>체크한 항목 − 청구할인 + 연회비 {formatMinor(sum, "KRW")} · 명세서 차이{" "}
          {statementAmount === null ? "청구 총액 입력 후 확인" : formatMinor(statementAmount - sum, "KRW")}
        </p>
        {statementAmount !== null && withdrawalAmount !== null && (
          <p className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
            <span>명세서 {formatMinor(statementAmount, "KRW")}</span>
            <span>− 출금 전 매출취소 {formatMinor(cancellationTotal, "KRW")}</span>
            <strong className="text-base">= {withdrawalAmount < 0 ? "차감 후 잔액" : "출금 예정액"} {formatMinor(withdrawalAmount, "KRW")}</strong>
          </p>
        )}
      </div>
      <label className="flex items-center gap-3 text-sm font-medium">
        <input
          type="checkbox"
          checked={value.verified}
          onChange={(e) => change({ ...value, verified: e.target.checked })}
        />
        개별 대조와 총액 일치를 확인하고 검산 완료
      </label>
      {(value.payment || (withdrawalAmount !== null && withdrawalAmount > 0)) && (
        <PaymentEditor value={value} change={change} book={book} defaultAmount={withdrawalAmount === null ? "" : String(withdrawalAmount)} />
      )}
      {withdrawalAmount !== null && withdrawalAmount <= 0 && (
        <p className="text-sm font-medium">출금할 금액이 없어요. 실제 출금 연결 없이 검산을 완료할 수 있어요.</p>
      )}
      {value.payment && actualAmount !== null && withdrawalAmount !== null && (
        <p aria-live="polite" className="text-sm font-medium tabular-nums">
          실제 출금액과 예정액 차이 {formatMinor(actualAmount - withdrawalAmount, "KRW")}
        </p>
      )}
      <p className="text-xs leading-6 text-muted-foreground">
        출금 전 매출취소를 체크하면 명세서에는 해당 매출이 남고, 청구할인을 적용한 금액만큼 출금 예정액이 줄어요.{" "}
        실제 납부를 연결하면 계좌에 출금을 기록하고 연회비는 납부일의 신규 정기지출로 반영해요.
      </p>
    </div>
  );
}
