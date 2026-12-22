"use client";

import { useMemo } from "react";
import { bookDate, parseDateQuery } from "@/lib/date";
import { resolveLocal, zoneChoices } from "@/lib/expense-time";
import { Field } from "./form-fields";

export function previewLocalTime(date: string, time: string | null, zone: string) {
  // Native date fields can be empty and HH:mm can be incomplete while typing.
  if (!parseDateQuery(date) || (time !== null && !/^\d{2}:\d{2}$/.test(time))) return null;
  try {
    const seoul = resolveLocal(date, time, zone);
    return { seoul, bookDay: bookDate(seoul.date, seoul.time) };
  } catch (error) {
    return { seoul: null, bookDay: undefined, error: error instanceof Error ? error.message : "현지 일시와 시간대를 확인해 주세요." };
  }
}

type Preview = ReturnType<typeof previewLocalTime>;

export function TimePreview({ preview, zone }: { preview: Preview; zone: string }) {
  if (!preview) return null;
  if (!preview.seoul) return <p role="alert" className="text-xs leading-5 text-destructive">{preview.error}</p>;
  return <div className="text-xs leading-5 text-muted-foreground tabular-nums" aria-live="polite">
    {zone !== "Asia/Seoul" && (preview.seoul.time
      ? <p>한국 시각 <span className="font-medium text-foreground">{preview.seoul.date} {preview.seoul.time}</span></p>
      : <p>시각 미확인 · 입력한 날짜를 유지해요.</p>)}
    <p>장부일 <span className="font-medium text-primary">{preview.bookDay}</span> · 한국 오전 5시 기준</p>
  </div>;
}

export function ExpenseZoneField({ label, zone, onChange, preview }: {
  label: string;
  zone: string;
  onChange: (zone: string) => void;
  preview: Preview;
}) {
  const choices = useMemo(() => zoneChoices(), []);
  const options = useMemo(() => choices.map(({ value, label }) =>
    <option key={value} value={value}>{label}</option>), [choices]);
  return <div className="grid min-w-0 items-center gap-2 sm:col-span-2 sm:grid-cols-2 sm:gap-4">
    <Field label={label}>
      <select className="form-control" value={zone} onChange={e => onChange(e.target.value)}>
        {!choices.some(option => option.value === zone) && <option value={zone}>{zone}</option>}
        {options}
      </select>
    </Field>
    <TimePreview preview={preview} zone={zone} />
  </div>;
}
