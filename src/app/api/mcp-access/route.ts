import { z } from "zod";
import { authenticatedStorage } from "@/lib/authenticated-repository";
import { localFailure, localJson, readLocalBody, requireLocal } from "@/lib/local-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    requireLocal(request);
    const book = await (await authenticatedStorage()).read();
    return localJson({ enabled: book.mcpWriteEnabled === true });
  } catch (error) { return localFailure(error); }
}

export async function PUT(request: Request) {
  try {
    const value = z.strictObject({ enabled: z.boolean() }).safeParse(await readLocalBody(request));
    if (!value.success) return localJson({ message: "쓰기 허용 여부를 선택해 주세요." }, 400);
    const storage = await authenticatedStorage();
    await storage.transact(async (book, persist) => {
      book.mcpWriteEnabled = value.data.enabled;
      await persist(book);
    });
    return localJson(value.data);
  } catch (error) { return localFailure(error); }
}
