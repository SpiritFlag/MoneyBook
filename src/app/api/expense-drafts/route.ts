import { z } from "zod";
import { authenticatedStorage } from "@/lib/authenticated-repository";
import { finalizeFields, finalizeFromEditor, PossibleDuplicate, putDraft } from "@/lib/draft-service";
import { draftExpenseSchema } from "@/lib/shared-draft";
import { expenseInputSchema } from "@/lib/expense";
import { localFailure, localJson, readLocalBody, requireLocal } from "@/lib/local-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const revision = z.number().int().positive();
const edit = z.strictObject({ id: z.uuid(), revision, expense: draftExpenseSchema });
const finalize = z.strictObject({ ...finalizeFields, revision, expense: expenseInputSchema });

export async function GET(request: Request) {
  try {
    requireLocal(request);
    const book = await (await authenticatedStorage()).read();
    return localJson(book.expenseDrafts ?? []);
  } catch (error) { return localFailure(error); }
}

export async function PUT(request: Request) {
  try {
    const input = edit.safeParse(await readLocalBody(request));
    if (!input.success) return localJson({ message: input.error.issues[0].message }, 400);
    const { id, revision, expense } = input.data;
    const storage = await authenticatedStorage();
    return localJson(await storage.transact(async (book, persist) => {
      const draft = putDraft(book, id, revision, expense);
      await persist(book);
      return draft;
    }));
  } catch (error) { return localFailure(error); }
}

export async function POST(request: Request) {
  try {
    const input = finalize.safeParse(await readLocalBody(request));
    if (!input.success) return localJson({ message: input.error.issues[0].message }, 400);
    const { id, revision, expense, allowDuplicate } = input.data;
    return localJson(await finalizeFromEditor(await authenticatedStorage(), id, revision, () => expense, allowDuplicate), 201);
  } catch (error) {
    if (error instanceof PossibleDuplicate) return localJson({ code: "possible_duplicate", message: error.message }, 409);
    return localFailure(error);
  }
}
