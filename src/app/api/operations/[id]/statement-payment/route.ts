import { z } from "zod";
import { authenticatedRepository } from "@/lib/authenticated-repository";
import { RepositoryError } from "@/lib/expense-repository";
import { localFailure, localJson, readLocalBody, requireLocal } from "@/lib/local-api";
import { operationInputSchema } from "@/lib/operations";

export const runtime = "nodejs";

const paymentRequest = z.object({
  revision: z.number().int().positive(),
  payment: operationInputSchema.shape.payment,
}).strict();

export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    requireLocal(request);
    const repository = await authenticatedRepository();
    const { id } = await params;
    const parsed = paymentRequest.safeParse(await readLocalBody(request));
    if (!parsed.success) return localJson({ message: "실제 납부 내역을 확인해 주세요." }, 400);
    const operations = await repository.listOperations();
    const statement = operations.find(row => row.kind === "statement" && row.id === id);
    if (!statement) throw new RepositoryError("카드 명세서를 찾을 수 없어요.", 404);
    if (!statement.verified) throw new RepositoryError("웹에서 명세서 검산을 먼저 완료해 주세요.", 409);
    if (statement.revision === parsed.data.revision + 1 &&
      JSON.stringify(statement.payment) === JSON.stringify(parsed.data.payment)) {
      return localJson(operations);
    }
    const updated = await repository.saveOperation({ ...statement, payment: parsed.data.payment }, id, parsed.data.revision);
    return localJson(updated);
  } catch (error) {
    return localFailure(error);
  }
}
