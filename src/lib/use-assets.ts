"use client";
import { bookFetch } from "./android-book";
import useSWR from "swr";
import type { Asset, AssetInput, AssetOrderInput, AssetVisibilityInput } from "./asset";
export const assetsKey = "/api/assets";
async function fetchAssets(url: string): Promise<Asset[]> {
  const response = await bookFetch(url, { cache: "no-store" });
  const body = await response.json();
  if (!response.ok) throw new Error(body.message ?? "자산을 불러오지 못했어요.");
  return body;
}
export function useAssets() { return useSWR<Asset[]>(assetsKey, fetchAssets, { dedupingInterval: 30_000, focusThrottleInterval: 30_000, errorRetryCount: 2 }); }
export async function saveAsset(id: string, asset: AssetInput, revision?: number): Promise<Asset[]> {
  const response = await bookFetch(assetsKey, { method: revision ? "PUT" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, asset, revision }) });
  const body = await response.json();
  if (!response.ok) throw Object.assign(new Error(body.message ?? "자산을 저장하지 못했어요."), { status: response.status });
  return body;
}
export function saveAssetOrder(input: AssetOrderInput): Promise<Asset[]> {
  return patchAssets(input, "자산 순서를 저장하지 못했어요.");
}
export function saveAssetVisibility(input: AssetVisibilityInput): Promise<Asset[]> {
  return patchAssets(input, "자산 숨김 설정을 저장하지 못했어요.");
}
async function patchAssets(input: AssetOrderInput | AssetVisibilityInput, message: string): Promise<Asset[]> {
  const response = await bookFetch(assetsKey, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) });
  const body = await response.json();
  if (!response.ok) throw new Error(body.message ?? message);
  return body;
}
