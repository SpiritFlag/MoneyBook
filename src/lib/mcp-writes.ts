import { createHash } from "node:crypto";
import { z } from "zod";
import { RepositoryError, type BookStorage } from "./expense-repository";
import { PossibleDuplicate, stagedRepository } from "./draft-service";
import { expenseTools } from "./mcp-expenses";
import { operationTools } from "./mcp-operations";

export const writeTools = { ...expenseTools, ...operationTools };
export type WriteName = keyof typeof writeTools;
export const writeFields = {
  requestId: z.uuid().describe("Fresh UUID for each intent. On timeout retry with the same ID and identical arguments."),
  expectedRevision: z.string().regex(/^\d{1,30}$/).describe("bookRevision from the latest read. On book_changed recheck before submitting."),
};
const request = z.object(writeFields);
export function writeAccess(enabled: boolean) {
  return { readOnly: !enabled, financialRecordsReadOnly: !enabled, allowedWrites: enabled ? Object.keys(writeTools) : [] };
}

export async function writeRecord(storage: BookStorage, name: WriteName, args: Record<string, unknown>) {
  const { requestId, expectedRevision, ...fields } = request.catchall(z.unknown()).parse(args);
  const tool = writeTools[name];
  const input = tool.schema.parse(fields);
  const payload = JSON.stringify([name, input]);
  if (payload.length > 200000) throw new RepositoryError("요청이 너무 커요. 상품 내역을 나눠 주세요.", 413);
  const hash = createHash("sha256").update(payload).digest("hex");
  return storage.transact(async (book, persist, revision) => {
    // Check consent and revision inside the same compare-and-swap on every retry.
    if (book.mcpWriteEnabled !== true) throw new RepositoryError("웹의 정리할 일에서 MCP 쓰기를 허용해 주세요.", 403);
    const prior = book.mcpRequests?.find(r => r.key === requestId);
    if (prior) {
      if (prior.hash !== hash) throw new RepositoryError("이 요청 ID로 이미 다른 내용을 기록했어요.", 409);
      return { bookRevision: String(revision), replayed: true, id: prior.id, status: prior.status,
        revision: prior.revision, posted: prior.status !== "draft" };
    }
    if (revision === undefined || String(revision) !== expectedRevision)
      throw new RepositoryError("장부가 변경됐어요. 최신 내용을 조회하고 다시 확인해 주세요.", 412);
    if (book.expenses.some(e => e.id === requestId) || book.operations.some(o => o.id === requestId) ||
        book.expenseDrafts?.some(d => d.id === requestId) || book.trash?.some(row =>
          row.expenses.some(e => e.id === requestId) || row.operations.some(o => o.id === requestId)))
      throw new RepositoryError("이미 사용한 요청 ID예요. 먼저 이전 기록을 확인해 주세요.", 409);
    // Discriminated registry: input was parsed with this exact tool's schema above.
    const result = await tool.execute(book, stagedRepository(book), input as never, requestId);
    const createdOperation = book.operations.find(op => op.id === requestId);
    if (createdOperation) createdOperation.createdVia = "mcp";
    const status = "status" in result ? result.status : name === "confirm_krw_amount" || name === "update_expense_details" ? "updated" : "recorded";
    const receipt = { key: requestId, hash, status, id: result.id, revision: result.revision };
    book.mcpRequests = [receipt, ...(book.mcpRequests ?? [])].slice(0, 256);
    await persist(book);
    return { ...result, status, bookRevision: String(revision + 1), replayed: false };
  });
}

export function writeError(error: unknown) {
  if (error instanceof PossibleDuplicate)
    return { code: "possible_duplicate", candidates: error.candidates, message: error.message };
  if (error instanceof RepositoryError) {
    const code = ({ 403: "write_disabled", 412: "book_changed", 409: "conflict", 404: "not_found", 400: "invalid_record" } as Record<number, string>)[error.status];
    return { code: code ?? "write_failed", message: error.message };
  }
  if (error instanceof z.ZodError) return { code: "invalid_record", message: error.issues[0].message };
  return { code: "write_failed", message: "저장 결과를 확인할 수 없어요. 같은 요청 ID로 다시 확인해 주세요." };
}
