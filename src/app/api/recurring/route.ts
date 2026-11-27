import { authenticatedRepository } from "@/lib/authenticated-repository";
import { localFailure, localJson, readLocalBody, requireLocal } from "@/lib/local-api";
import { recurringEndSchema } from "@/lib/recurring";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    requireLocal(request);
    const repository = await authenticatedRepository();
    return localJson(await repository.listRecurring());
  } catch (error) { return localFailure(error); }
}

export async function POST(request: Request) {
  try {
    requireLocal(request);
    const repository = await authenticatedRepository();
    const input = recurringEndSchema.safeParse(await readLocalBody(request));
    if (!input.success) return localJson({ message: input.error.issues[0].message }, 400);
    return localJson(await repository.endRecurring(input.data));
  } catch (error) { return localFailure(error); }
}
