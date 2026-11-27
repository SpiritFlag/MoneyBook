import type { Asset } from "./asset";
import type { Card } from "./card";
import type { ExpenseInput } from "./expense";
import type { OperationInput } from "./operations";

export function availableForEntry(asset: Asset, selectedId?: string | null) {
  return !asset.hidden || asset.id === selectedId;
}

function newlyHidden(assets: readonly Asset[], id?: string | null, savedId?: string | null) {
  return Boolean(id && id !== savedId && assets.some(asset => asset.id === id && asset.hidden));
}

// A new expense can inherit payment details from an asset, a debit card, a template or last month's entry.
export function expenseWithAvailableAssets(draft: ExpenseInput, assets: readonly Asset[], cards: readonly Card[], saved?: ExpenseInput): ExpenseInput {
  const debitAccount = (cardId?: string | null) => cardId ? cards.find(card => card.id === cardId)?.assetId : undefined;
  if (newlyHidden(assets, debitAccount(draft.debitCardId) ?? draft.assetId, debitAccount(saved?.debitCardId) ?? saved?.assetId)) {
    return { ...draft, assetId: null, debitCardId: null, paymentMethod: "", topup: null };
  }
  const topup = draft.topup;
  if (topup && newlyHidden(assets, debitAccount(topup.debitCardId) ?? topup.fromId, debitAccount(saved?.topup?.debitCardId) ?? saved?.topup?.fromId)) {
    return { ...draft, topup: { ...topup, fromId: "", debitCardId: topup.debitCardId === undefined ? undefined : "" } };
  }
  return draft;
}

// Revalidation can hide an asset while a form is open. Only persisted links in the same field survive.
export function operationWithAvailableAssets(draft: OperationInput, assets: readonly Asset[], saved?: OperationInput): OperationInput {
  if (!assets.some(asset => asset.hidden)) return draft;
  let next = draft;
  if (newlyHidden(assets, draft.assetId, saved?.assetId)) next = { ...next, assetId: "" };
  if (draft.payment && newlyHidden(assets, draft.payment.assetId, saved?.payment?.assetId)) {
    next = { ...next, payment: { ...draft.payment, assetId: "" } };
  }
  if (draft.transitFunding && newlyHidden(assets, draft.transitFunding.fromId, saved?.transitFunding?.fromId)) {
    next = { ...next, transitFunding: { ...draft.transitFunding, fromId: "" } };
  }
  if (draft.kind === "transfer") {
    const rows = draft.rows.map(row => {
      const original = saved?.rows.find(candidate => candidate.id === row.id);
      const clearFrom = newlyHidden(assets, row.fromId, original?.fromId);
      const clearTo = newlyHidden(assets, row.toId, original?.toId);
      if (!clearFrom && !clearTo) return row;
      return {
        ...row,
        ...(clearFrom && { fromId: "", debitCardId: row.debitCardId === undefined ? undefined : "" }),
        ...(clearTo && { toId: "", rate: "" }),
      };
    });
    next = { ...next, rows };
  }
  return next;
}
