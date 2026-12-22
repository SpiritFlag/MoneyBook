"use client";

import { useState } from "react";
import useSWR from "swr";

const accessKey = "/api/mcp-access";

async function access(enabled?: boolean): Promise<{ enabled: boolean }> {
  const response = await fetch(accessKey, enabled === undefined ? { cache: "no-store" } : {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ enabled }),
  });
  const body = await response.json();
  if (!response.ok) throw new Error(body.message ?? "MCP 쓰기 설정을 확인하지 못했어요.");
  return body;
}

export function McpAccess() {
  const { data, error, mutate } = useSWR(accessKey, () => access(), { errorRetryCount: 2 });
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  async function change() {
    if (!data || saving || error) return;
    setSaving(true);
    setMessage("");
    try {
      await mutate(access(!data.enabled), { revalidate: false });
    } catch {
      setMessage("설정 변경을 확인하지 못했어요. 현재 상태를 다시 확인해 주세요.");
      await mutate().catch(() => {});
    } finally {
      setSaving(false);
    }
  }
  return <section className="mb-6 rounded-2xl border border-border bg-card px-4 py-4 sm:px-6" aria-labelledby="mcp-access-label">
    <div className="flex items-center justify-between gap-3">
      <h2 id="mcp-access-label" className="text-sm font-semibold">MCP 쓰기 허용</h2>
      {error ? <button type="button" onClick={() => void mutate()} className="text-xs text-primary underline">다시 확인</button>
        : !data ? <span role="status" className="text-xs text-muted-foreground">확인 중…</span>
        : <button type="button" role="switch" aria-labelledby="mcp-access-label" aria-describedby="mcp-access-scope" aria-checked={data.enabled}
            className="flex items-center gap-2 rounded-lg py-1 text-xs font-medium text-primary disabled:opacity-60" disabled={saving} onClick={change}>
          {saving ? "변경 중…" : data.enabled ? "허용" : "꺼짐"}
          <span aria-hidden="true" className={`flex h-6 w-11 items-center rounded-full p-1 ${data.enabled ? "justify-end bg-primary" : "bg-muted-foreground"}`}><span className="size-4 rounded-full bg-white" /></span>
        </button>}
    </div>
    <p id="mcp-access-scope" className="mt-2 text-xs leading-5 text-muted-foreground">
      허용하면 승인한 연결 앱이 내 장부에 지출·이체·충전·교통·수입·분담금 회수와 초안을 기록할 수 있어요. 기존 지출은 명세 보완과 원화 금액 확정만 가능하고 거래를 삭제할 수 없어요.
    </p>
    {(error || message) && <p role="alert" className="mt-2 text-xs text-destructive">{error ? "현재 설정을 불러오지 못했어요." : message}</p>}
  </section>;
}
