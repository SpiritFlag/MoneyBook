import "server-only";
import { auth } from "@clerk/nextjs/server";
import { RepositoryError, createBookRepository } from "./expense-repository";
import { createNeonStorage } from "./neon-repository";

export async function authenticatedStorage() {
  const { userId } = await auth();
  if (!userId) throw new RepositoryError("로그인 후 장부를 열어 주세요.", 401);
  return createNeonStorage(userId, process.env.DATABASE_URL ?? "");
}

export async function authenticatedRepository() {
  return createBookRepository(await authenticatedStorage());
}
