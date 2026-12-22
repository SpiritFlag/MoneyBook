import { parseDateQuery } from "./date";
import { followsPaymentTime, type ExpenseInput } from "./expense";

const SEOUL = "Asia/Seoul";
const popularZones = new Map([
  [SEOUL, "대한민국"],
  ["Asia/Kuching", "말레이시아 · 사바/사라왁"],
  ["Asia/Kuala_Lumpur", "말레이시아 · 쿠알라룸푸르"],
  ["Asia/Tokyo", "일본"], ["Asia/Bangkok", "태국"], ["Asia/Ho_Chi_Minh", "베트남"],
  ["Asia/Singapore", "싱가포르"], ["Asia/Manila", "필리핀"], ["Asia/Taipei", "대만"],
  ["Asia/Hong_Kong", "홍콩"], ["Asia/Shanghai", "중국 · 상하이"], ["Asia/Makassar", "인도네시아 · 발리"],
  ["Asia/Jakarta", "인도네시아 · 자카르타"], ["Asia/Dubai", "아랍에미리트 · 두바이"],
  ["Australia/Sydney", "호주 · 시드니"], ["Pacific/Honolulu", "미국 · 하와이"],
  ["America/Los_Angeles", "미국 · 로스앤젤레스"], ["America/New_York", "미국 · 뉴욕"],
  ["Europe/London", "영국 · 런던"], ["Europe/Paris", "프랑스 · 파리"], ["UTC", "UTC"],
]);

export function zoneLabel(zone: string): string {
  return popularZones.get(zone) ?? zone.replaceAll("_", " ");
}

export function zoneChoices() {
  const zones = new Set([...popularZones.keys(), ...(Intl.supportedValuesOf?.("timeZone") ?? [])]);
  return Array.from(zones, value => ({
    value, label: value === "Asia/Kuching" ? "말레이시아 · 사바/사라왁 (셈포르나·코타키나발루)" : zoneLabel(value),
  }));
}

type Stamp = { date: string; time: string | null };
type LocalEvent = NonNullable<ExpenseInput["paymentLocal"]>;
export type ExpenseTimeDraft = ExpenseInput & { paymentTimeZone?: string; useTimeZone?: string };

const formatters = new Map<string, Intl.DateTimeFormat>();
function formatter(zone: string) {
  const cached = formatters.get(zone);
  if (cached) return cached;
  try {
    if (zone.length > 80 || (zone !== "UTC" && !/^[A-Za-z]+(?:\/[A-Za-z0-9_+.-]+)+$/.test(zone))) throw new RangeError();
    const result = new Intl.DateTimeFormat("en-GB", {
      timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit",
    });
    if (formatters.size >= 64) formatters.clear();
    formatters.set(zone, result);
    return result;
  } catch {
    throw new Error("지원하는 지역 시간대를 선택해 주세요.");
  }
}

// Interpret the formatted wall clock as a UTC number solely for comparing wall times.
function wallClock(instant: number, fmt: Intl.DateTimeFormat): number {
  const parts = Object.fromEntries(fmt.formatToParts(instant).map(part => [part.type, Number(part.value)]));
  return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
}

export function resolveLocal(date: string, time: string | null, timeZone: string): Stamp {
  if (!parseDateQuery(date) || (time !== null && !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)))
    throw new Error("날짜와 시각을 확인해 주세요.");
  if (timeZone === SEOUL) return { date, time };
  const zone = formatter(timeZone);
  if (time === null) return { date, time: null };

  const wall = Date.parse(date + "T" + time + ":00Z");
  // Probe both sides of a possible offset change, then round-trip each candidate.
  // A skipped clock time has no match, a repeated one has two.
  const span = 36 * 3_600_000;
  const offsets = new Set([wall - span, wall, wall + span].map(at => wallClock(at, zone) - at));
  const matches = [...offsets].map(offset => wall - offset).filter(at => wallClock(at, zone) === wall);
  if (!matches.length) throw new Error("시계가 앞당겨져 현지에 존재하지 않는 시각이에요. 날짜와 시각을 확인해 주세요.");
  if (matches.length > 1) throw new Error("시계가 뒤로 돌아가 두 번 있는 현지 시각이에요. 확인된 한국 시각으로 입력해 주세요.");
  const seoul = new Date(wallClock(matches[0], formatter(SEOUL))).toISOString();
  if (!parseDateQuery(seoul.slice(0, 10))) throw new Error("한국 시각으로 변환한 날짜가 지원 범위를 벗어나요.");
  return { date: seoul.slice(0, 10), time: seoul.slice(11, 16) };
}

// The editor works entirely in wall time. Remove the saved originals from the
// draft so that a restored, partly edited draft cannot reuse an old timestamp.
export function toLocalDraft(value: ExpenseInput): ExpenseTimeDraft {
  const { paymentLocal, useLocal, ...draft } = value;
  return {
    ...draft,
    ...(paymentLocal || useLocal ? { useTimeFollowsPayment: value.useKind === "once" && followsPaymentTime(value) } : {}),
    paymentDate: paymentLocal?.date ?? value.paymentDate, time: paymentLocal ? paymentLocal.time : value.time,
    useDate: useLocal?.date ?? value.useDate, useTime: useLocal ? useLocal.time : value.useTime,
    paymentTimeZone: paymentLocal?.timeZone ?? SEOUL, useTimeZone: useLocal?.timeZone ?? SEOUL,
  };
}

export function toSeoulExpense(draft: ExpenseTimeDraft): ExpenseInput {
  const { paymentTimeZone = SEOUL, useTimeZone, ...value } = draft;
  const once = value.useKind === "once";
  const linked = once && (value.useTimeFollowsPayment ??
    (value.useTime === value.time && (!useTimeZone || useTimeZone === paymentTimeZone)));
  const payment = { date: value.paymentDate, time: value.time, timeZone: paymentTimeZone };
  const use = {
    // Period dates are calendar boundaries. An older draft may still have a
    // linked-date flag even though its start differs from the billing date.
    date: once && value.useDateFollowsPayment ? payment.date : value.useDate,
    time: once ? (linked ? payment.time : value.useTime) : null,
    timeZone: once ? (linked ? paymentTimeZone : useTimeZone ?? SEOUL) : SEOUL,
  };
  const paid = resolveLocal(payment.date, payment.time, payment.timeZone);
  const used = resolveLocal(use.date, use.time, use.timeZone);
  const foreign = payment.timeZone !== SEOUL || use.timeZone !== SEOUL;
  return {
    ...value, paymentDate: paid.date, time: paid.time, useDate: used.date, useTime: used.time,
    ...(foreign ? { useTimeFollowsPayment: linked, useDateFollowsPayment: value.useDateFollowsPayment ?? payment.date === use.date } : {}),
    paymentLocal: payment.timeZone === SEOUL ? undefined : payment,
    useLocal: use.timeZone === SEOUL ? undefined : use,
  };
}

// Validate on write only. Reading historical records must not depend on the
// host's current tzdata matching the version used when they were saved.
export function checkExpenseTimes(value: ExpenseInput) {
  if (!value.paymentLocal && !value.useLocal) return;
  if (value.useKind === "period" && value.useLocal) throw new Error("기간형 이용은 시작일과 종료일만 입력해 주세요.");
  const expected = toSeoulExpense(toLocalDraft(value));
  const same = (a?: LocalEvent, b?: LocalEvent) =>
    a?.date === b?.date && a?.time === b?.time && a?.timeZone === b?.timeZone;
  if (value.paymentDate !== expected.paymentDate || value.time !== expected.time ||
      value.useDate !== expected.useDate || value.useTime !== expected.useTime ||
      !same(value.paymentLocal, expected.paymentLocal) || !same(value.useLocal, expected.useLocal)) {
    throw new Error("현지 시각과 한국 시각이 맞지 않아요. 결제·이용 일시와 시간대를 확인해 주세요.");
  }
}

export function formatLocalEvent(value: ExpenseInput, event: "payment" | "use"): string | null {
  const local = event === "payment" ? value.paymentLocal : value.useLocal;
  if (!local) return null;
  const label = zoneLabel(local.timeZone) + " " + local.date;
  if (!local.time) return label + " · 시각 미확인";
  const korea = event === "payment" ? [value.paymentDate, value.time] : [value.useDate, value.useTime];
  return label + " " + local.time + " · 한국 " + korea.join(" ");
}

export function separateExpenseEvents(expense: ExpenseInput) {
  return expense.useKind === "period" || expense.useDate !== expense.paymentDate ||
    expense.useTime !== expense.time || expense.useLocal?.timeZone !== expense.paymentLocal?.timeZone;
}
