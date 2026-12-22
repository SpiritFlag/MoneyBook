import { z } from "zod";
import { finalizeFields, finalizeFromEditor, PossibleDuplicate } from "@/lib/draft-service";
import { clerkClient } from "@clerk/nextjs/server";
import { parseDateQuery, todayInBook, todayInSeoul } from "@/lib/date";
import { RepositoryError } from "@/lib/expense-repository";
import { localFailure, localJson, readLocalBody, requireLocal } from "@/lib/local-api";
import {
  mobileAsset, mobileCard, mobileDay, mobileDraftSchema, mobileEditorOptions, mobileLoanPayments, mobileMonth, mobileOperationDefaults,
  mobileExpenseInput, simpleMobileDraftSchema, mobileRecord, mobileRecordKey, mobileSearch, mobileSection, saveMobileDraft, trashMobileRecord,
} from "@/lib/mobile-book";
import { createNeonBookSnapshotReader, createNeonStorage, createNeonRepository } from "@/lib/neon-repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function mobileAccount(request: Request) {
  requireLocal(request);
  const token = /^Bearer +(\S+)$/i.exec(request.headers.get("authorization") ?? "")?.[1];
  if (!token)
    throw new RepositoryError("로그인 후 장부를 열어 주세요.", 401);
  // Only the native client's explicit session token can identify the account.
  const bearer = new Request(request.url, { headers: { authorization: "Bearer " + token } });
  const clerk = await clerkClient();
  const state = await clerk.authenticateRequest(bearer, { acceptsToken: "session_token" });
  const userId = state.toAuth()?.userId;
  if (!userId) throw new RepositoryError("로그인 후 장부를 열어 주세요.", 401);
  return { userId, connection: process.env.DATABASE_URL ?? "" };
}

function validDate(value: string | null) {
  if (value === null) return null;
  const date = parseDateQuery(value);
  if (!date) throw new RepositoryError("날짜를 확인해 주세요.", 400);
  return date;
}

export async function GET(request: Request) {
  try {
    const { userId, connection } = await mobileAccount(request);
    const params = new URL(request.url).searchParams;
    const date = validDate(params.get("date"));
    const record = params.get("record");
    const kind = params.get("kind");
    const asset = params.get("asset");
    const card = params.get("card");
    const month = params.get("month");
    const section = params.get("section");
    const query = params.get("q");
    const start = validDate(params.get("start")) ?? "";
    const end = validDate(params.get("end")) ?? "";
    const validKind = kind === "expense" || kind === "operation" || kind === "loan";
    if (record !== null && (!record || !validKind)) throw new RepositoryError("거래 종류를 확인해 주세요.", 400);
    if (month !== null) validDate(month + "-01");
    if (query !== null && (query.length > 120 || (start && end && start > end)))
      throw new RepositoryError("검색어와 조회 기간을 확인해 주세요.", 400);
    const now = new Date();
    const operation = params.get("operation");
    if (operation !== null) return localJson(mobileOperationDefaults(operation, date ?? todayInSeoul(now)));
    const { book } = await createNeonBookSnapshotReader(userId, connection)();
    if (params.get("editor") === "1") return localJson(mobileEditorOptions(book));
    const loanPayments = params.get("loanPayments");
    if (loanPayments !== null) return localJson(mobileLoanPayments(book, loanPayments));
    if (record && validKind) return localJson(mobileRecord(book, record, kind));
    if (asset) return localJson(mobileAsset(
      book, asset, date ?? todayInSeoul(now), params.get("assetMonth"), params.get("assetKind") ?? "all",
    ));
    if (card !== null) return localJson(mobileCard(book, card, start, end));
    if (section !== null) return localJson(mobileSection(book, section, month ?? undefined));
    if (month !== null) return localJson(mobileMonth(book, month));
    if (query !== null) return localJson(mobileSearch(book, query, start, end, params.get("collection") ?? undefined));
    return localJson(mobileDay(book, date ?? todayInBook(now), now, params.get("offline") === "1"));
  } catch (error) {
    return localFailure(error);
  }
}

export async function POST(request: Request) {
  try {
    const { userId, connection } = await mobileAccount(request);
    const body = await readLocalBody(request);
    if (body && typeof body === "object" && "kind" in body && body.kind === "finalize-expense-draft") {
      const parsed = z.strictObject({ ...finalizeFields, kind: z.literal("finalize-expense-draft"),
        draftRevision: z.number().int().positive(), expense: simpleMobileDraftSchema.extend({ kind: z.literal("expense") }),
      }).safeParse(body);
      if (!parsed.success) return localJson({ message: parsed.error.issues[0].message }, 400);
      const { id, draftRevision, expense, allowDuplicate } = parsed.data;
      if (expense.id !== id || expense.revision !== undefined) return localJson({ message: "초안 ID를 확인해 주세요." }, 400);
      const entries = await finalizeFromEditor(createNeonStorage(userId, connection), id, draftRevision,
        book => {
          const value = mobileExpenseInput(book, expense);
          if (expense.currency && value.currency !== expense.currency) throw new RepositoryError("초안 통화와 결제수단을 다시 확인해 주세요.", 400);
          return value;
        }, allowDuplicate);
      return localJson({ id, kind: "expense", date: entries.find(e => e.id === id)!.paymentDate }, 201);
    }
    const draft = mobileDraftSchema.safeParse(body);
    if (!draft.success) return localJson({ message: draft.error.issues[0].message }, 400);
    const { book } = await createNeonBookSnapshotReader(userId, connection)();
    const saved = await saveMobileDraft(book, createNeonRepository(userId, connection), draft.data);
    const newRecord = ["expense", "income", "transfer", "operation", "asset", "card", "currency", "loan-payment", "template-copy"]
      .includes(draft.data.kind);
    const created = newRecord && (!("revision" in draft.data) || draft.data.revision == null);
    return localJson(saved, created ? 201 : 200);
  } catch (error) {
    if (error instanceof PossibleDuplicate) return localJson({ code: "possible_duplicate", message: error.message }, 409);
    return localFailure(error);
  }
}

export async function DELETE(request: Request) {
  try {
    const { userId, connection } = await mobileAccount(request);
    const record = mobileRecordKey.safeParse(await readLocalBody(request));
    if (!record.success) return localJson({ message: record.error.issues[0].message }, 400);
    const read = async () => (await createNeonBookSnapshotReader(userId, connection)()).book;
    return localJson(await trashMobileRecord(
      await read(), createNeonRepository(userId, connection), record.data, read,
    ));
  } catch (error) {
    return localFailure(error);
  }
}
