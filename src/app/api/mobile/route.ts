import { clerkClient } from "@clerk/nextjs/server";
import { parseDateQuery, todayInBook, todayInSeoul } from "@/lib/date";
import { RepositoryError } from "@/lib/expense-repository";
import { localFailure, localJson, readLocalBody, requireLocal } from "@/lib/local-api";
import {
  mobileAsset, mobileDay, mobileDraftSchema, mobileMonth, mobileRecord,
  mobileRecordKey, mobileSearch, mobileSection, saveMobileDraft,
} from "@/lib/mobile-book";
import { createNeonBookSnapshotReader, createNeonRepository } from "@/lib/neon-repository";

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
    const { book } = await createNeonBookSnapshotReader(userId, connection)();
    const now = new Date();
    if (record && validKind) return localJson(mobileRecord(book, record, kind));
    if (asset) return localJson(mobileAsset(book, asset, date ?? todayInSeoul(now)));
    if (month !== null) return localJson(mobileMonth(book, month));
    if (section !== null) return localJson(mobileSection(book, section));
    if (query !== null) return localJson(mobileSearch(book, query, start, end));
    return localJson(mobileDay(book, date ?? todayInBook(now), now));
  } catch (error) {
    return localFailure(error);
  }
}

export async function POST(request: Request) {
  try {
    const { userId, connection } = await mobileAccount(request);
    const draft = mobileDraftSchema.safeParse(await readLocalBody(request));
    if (!draft.success) return localJson({ message: draft.error.issues[0].message }, 400);
    const { book } = await createNeonBookSnapshotReader(userId, connection)();
    const saved = await saveMobileDraft(book, createNeonRepository(userId, connection), draft.data);
    return localJson(saved, draft.data.revision === undefined ? 201 : 200);
  } catch (error) {
    return localFailure(error);
  }
}

export async function DELETE(request: Request) {
  try {
    const { userId, connection } = await mobileAccount(request);
    const record = mobileRecordKey.safeParse(await readLocalBody(request));
    if (!record.success) return localJson({ message: record.error.issues[0].message }, 400);
    const { id, kind, revision } = record.data;
    if (kind === "operation") {
      const { book } = await createNeonBookSnapshotReader(userId, connection)();
      if (book.operations.some(operation => operation.id === id && operation.kind === "statement"))
        throw new RepositoryError("카드 명세서는 웹에서 관리해 주세요.", 400);
    }
    await createNeonRepository(userId, connection).moveToTrash(kind, id, revision);
    return localJson({ id, kind });
  } catch (error) {
    return localFailure(error);
  }
}
