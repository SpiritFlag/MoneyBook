"use client";
import { useCurrencies } from "@/lib/use-currencies";
import { GameCurrencies } from "./game-currencies";
import Link from "next/link";
import { useRef, useState } from "react";
import { DragDropProvider } from "@dnd-kit/react";
import { move } from "@dnd-kit/helpers";
import { SortableAssetRow } from "./sortable-asset-row";
import { Wallet, Plus } from "lucide-react";
import { Button } from "./ui/button";
import { DemoNotice, LedgerState } from "./ledger-state";
import { useAssets, saveAssetOrder, saveAssetVisibility } from "@/lib/use-assets";
import { useOperations } from "@/lib/use-operations";
import { operationPostings } from "@/lib/operations";
import { useExpenses } from "@/lib/use-expenses";
import { assetPosition, type Asset } from "@/lib/asset";

import { parseDateQuery } from "@/lib/date";

export function AssetOverview({ today }: { today: string }) {
  const { formatMinor } = useCurrencies();
  const assets = useAssets();
  const expenses = useExpenses(); const operations = useOperations();
  const [date, setDate] = useState(today);
  const [mode, setMode] = useState<"view" | "order" | "visibility">("view");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [status, setStatus] = useState("");
  const draggedAssets = useRef<Asset[] | null>(null);
  const busy = useRef(false);
  const postings = operationPostings(operations.data ?? [], assets.data ?? []);
  const positions = (assets.data ?? []).map((asset) => ({ asset, position: assetPosition(asset, expenses.data ?? [], date, postings) }));
  const visiblePositions = positions.filter(({ asset }) => !asset.hidden);
  const rows = mode === "visibility" ? positions : visiblePositions;
  const ready = !!assets.data && !!expenses.data && !!operations.data;
  const total = positions.reduce((sum, { position }) => sum + (position.won ?? 0), 0);
  const excluded = positions.filter(({ position }) => position.won === null).map(({ asset, position }) => {
    let reason = "원화 평가 미확정";
    if (!position.effective) reason = "잔액 기준일 이전";
    else if (position.balance === null) reason = "잔액 미확인";
    return { asset, reason };
  });
  const excludedLabels = excluded
    .filter(({ asset }) => !asset.hidden || mode === "visibility")
    .map(({ asset, reason }) => `${asset.name} · ${reason}`);
  const hiddenExclusions = excluded.length - excludedLabels.length;
  if (hiddenExclusions) excludedLabels.push(`숨긴 자산 ${hiddenExclusions}개`);
  const hasTotal = positions.length === 0 || excluded.length < positions.length;
  const error = assets.error ?? expenses.error ?? operations.error;

  function toggleMode(next: "order" | "visibility") {
    setMode(mode === next ? "view" : next);
    setSaveError("");
    setStatus("");
  }

  async function persist(update: () => Promise<Asset[]>, optimistic: Asset[], message: string) {
    if (busy.current) return;
    busy.current = true;
    setSaving(true);
    setSaveError("");
    setStatus("");
    try {
      await assets.mutate(update(), { optimisticData: optimistic, rollbackOnError: true, revalidate: false });
      setStatus(message);
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : "자산 설정을 저장하지 못했어요.");
      await assets.mutate().catch(() => undefined);
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }

  function toggleVisibility(asset: Asset) {
    if (!assets.data) return;
    const hidden = !asset.hidden;
    const optimistic = assets.data.map(item => item.id === asset.id ? { ...item, hidden } : item);
    void persist(
      () => saveAssetVisibility({ id: asset.id, hidden, revision: asset.revision }),
      optimistic,
      hidden ? `${asset.name} 자산을 숨겼어요.` : `${asset.name} 자산을 다시 표시해요.`,
    );
  }

  return <>
    <header className="mb-7 flex items-start justify-between gap-4"><div><p className="mb-2 text-xs font-semibold tracking-widest text-primary">내 돈이 머무는 곳</p><h1 className="text-3xl font-bold">자산 현황</h1><p className="mt-3 text-sm text-muted-foreground">원래 단위의 잔액과 원화 가치를 함께 확인하세요.</p></div><Button asChild><Link href="/assets/new"><Plus size={16} />자산 추가</Link></Button></header>
    <section className="daily-summary book-sheet mb-6 rounded-3xl p-6 sm:p-8"><div className="flex flex-wrap items-start justify-between gap-5"><div><p className="text-xs text-muted-foreground">등록 자산의 원화 평가 합계{positions.length > visiblePositions.length && " (숨긴 자산 포함)"}</p><p className="mt-3 text-4xl font-bold text-primary tabular-nums">{ready && !error && hasTotal ? formatMinor(total, "KRW") : "—"}</p>{ready && !error && excluded.length > 0 && (
      <div className="mt-3 text-sm text-amber-800">
        {excluded.length === 1 ? <p>{excludedLabels[0]} (합계에서 제외)</p> :
          <details><summary className="cursor-pointer">합계에서 제외된 자산 {excluded.length}개</summary>
            <ul className="mt-2 space-y-1">{excludedLabels.map(label => <li key={label}>{label}</li>)}</ul>
          </details>}
      </div>
    )}</div><label className="grid gap-2 text-xs text-muted-foreground">잔액 조회일<input type="date" className="form-control" min="1900-01-01" max="9999-12-31" value={date} onChange={(e) => { if (parseDateQuery(e.target.value)) setDate(e.target.value); }} /></label></div><p className="mt-5 text-xs leading-6 text-muted-foreground">조회일까지 기록한 잔액에 각 자산의 현재 입력 환율을 적용해요. 과거 환율 조회나 전체 순자산(부채 포함) 합계는 아니에요.</p></section>
    {!ready || error ? <LedgerState error={error} retry={() => { void assets.mutate(); void expenses.mutate(); void operations.mutate(); }} /> : positions.length ? <section aria-label="자산 목록">
      <div className="mb-3 flex flex-wrap items-center justify-end gap-2">
        {mode === "order" && <p className="mr-auto text-xs text-muted-foreground">손잡이로 옮기면 입력 화면의 자산 순서에도 바로 저장돼요.</p>}
        {(visiblePositions.length > 1 || mode === "order") && (
          <Button type="button" size="sm" variant="outline" disabled={saving} aria-pressed={mode === "order"} onClick={() => toggleMode("order")}>
            {mode === "order" ? "편집 닫기" : "순서 편집"}
          </Button>
        )}
        <Button type="button" size="sm" variant={mode === "visibility" ? "secondary" : "outline"} disabled={saving} aria-pressed={mode === "visibility"} onClick={() => toggleMode("visibility")}>
          {mode === "visibility" ? "숨김/해제 닫기" : "숨김/해제"}
        </Button>
      </div>
      {saveError && <p role="alert" className="mb-3 rounded-xl bg-red-50 p-4 text-sm text-red-700">{saveError}</p>}
      <p role="status" aria-live="polite" className="mb-2 text-xs text-primary">{saving ? "자산 설정을 저장하고 있어요…" : status}</p>
      <DragDropProvider onDragStart={() => { draggedAssets.current = assets.data ?? []; }} onDragEnd={event => {
        const original = draggedAssets.current ?? assets.data ?? [];
        draggedAssets.current = null;
        if (mode !== "order" || event.canceled || busy.current) return;
        const visible = original.filter(asset => !asset.hidden);
        const moved = move(visible, event);
        if (moved.every((asset, index) => asset.id === visible[index].id)) return;
        // Only visible rows are draggable. Keep hidden assets in their saved slots.
        let next = 0;
        const reordered = original.map(asset => asset.hidden ? asset : moved[next++]);
        void persist(
          () => saveAssetOrder({ ids: reordered.map(asset => asset.id), expectedIds: original.map(asset => asset.id) }),
          reordered,
          "자산 순서를 저장했어요. 다른 자산 선택 목록에도 적용했어요.",
        );
      }}>
        {rows.length ? <ul className="space-y-2">{rows.map(({ asset, position }, index) => (
          <SortableAssetRow key={asset.id} asset={asset} position={position} index={index}
            editingOrder={mode === "order" && rows.length > 1} saving={saving}
            onToggleHidden={mode === "visibility" ? toggleVisibility : undefined} />
        ))}</ul> : <p className="book-sheet rounded-2xl bg-card p-6 text-center text-sm text-muted-foreground">모든 자산이 숨겨져 있어요. ‘숨김/해제’에서 다시 표시할 수 있어요.</p>}
      </DragDropProvider>
    </section> : <div className="book-sheet rounded-3xl bg-card px-6 py-16 text-center"><Wallet className="mx-auto mb-4 text-primary" size={32} /><h2 className="text-lg font-semibold">첫 자산을 등록해 보세요</h2><p className="mt-3 text-sm text-muted-foreground">계좌, 현금, 외화 지갑, 게임 재화를 같은 방식으로 관리해요.</p><Button asChild className="mt-6"><Link href="/assets/new">자산 추가하기</Link></Button></div>}
    <GameCurrencies />
    <DemoNotice />
  </>;
}
