"use client";

import { useRef, useState } from "react";
import { useSWRConfig } from "swr";
import { bookFetch } from "@/lib/android-book";
import { statementRows, statementWithdrawalAmount, type BookData, type Operation } from "@/lib/operations";
import { useEditorDraft } from "@/lib/use-editor-draft";
import { operationsKey } from "@/lib/use-operations";
import { PaymentEditor } from "./operation-editors";
import { Button } from "./ui/button";

export function StatementPaymentForm({ statement, book }: { statement: Operation; book: BookData }) {
  const draft = useEditorDraft("statement-payment:" + statement.id, () => ({ payment: statement.payment }), statement);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const sending = useRef(false);
  const { mutate } = useSWRConfig();
  const withdrawal = statementWithdrawalAmount(statement, statementRows(statement, book, statement.id));
  const payment = draft.value.payment;

  return <form className="mt-6 space-y-4 rounded-2xl bg-secondary/35 p-4" onSubmit={async event => {
    event.preventDefault();
    if (sending.current) return;
    sending.current = true;
    const attempt = draft.pending ?? draft.begin({ payment });
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await bookFetch("/api/operations/" + encodeURIComponent(attempt.id) + "/statement-payment", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ revision: attempt.revision, payment: attempt.payload.payment }),
      });
      const updated = await response.json();
      if (!response.ok) {
        throw Object.assign(new Error(updated.message ?? "납부 기록을 저장하지 못했어요."), { status: response.status });
      }
      draft.complete(attempt);
      await mutate(operationsKey, updated, { revalidate: false });
      setNotice("실제 납부 내역을 저장했어요.");
    } catch (cause) {
      draft.reject(attempt, cause);
      setError(cause instanceof Error ? cause.message : "납부 기록을 저장하지 못했어요.");
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }}>
    <h3 className="text-base font-semibold">실제 납부 기록</h3>
    <fieldset disabled={busy || Boolean(draft.pending)}>
      <PaymentEditor value={{ ...statement, payment }} book={book} defaultAmount={withdrawal === null ? "" : String(withdrawal)}
        change={value => { draft.update({ payment: value.payment }); setNotice(""); setError(""); }} />
    </fieldset>
    {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
    {notice ? <p role="status" className="text-sm text-primary">{notice}</p> : null}
    <div className="flex flex-wrap gap-2">
      <Button type="submit" disabled={busy || (!draft.pending && payment === null && statement.payment === null)}>
        {busy ? "저장 중…" : draft.pending ? "저장 결과 다시 확인" : "납부 기록 저장"}
      </Button>
      {draft.dirty && !draft.pending ? <Button type="button" variant="ghost" onClick={draft.discard}>변경 취소</Button> : null}
    </div>
  </form>;
}
