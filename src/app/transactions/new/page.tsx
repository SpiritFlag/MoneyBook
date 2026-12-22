import { ExpenseCreate } from "@/components/expense-create";
import { parseDateQuery, todayInSeoul } from "@/lib/date";
export const dynamic = "force-dynamic";
export const metadata = { title: "지출 기록 · 머니북" };
export default async function Page({ searchParams }: { searchParams: Promise<{ date?: string; asset?: string; template?: string; card?: string; recurring?: string; month?: string; draft?: string }> }) {
  const query = await searchParams;
  const requestedDate = parseDateQuery(query.date ?? null);
  return <ExpenseCreate requestedDate={requestedDate} date={requestedDate ?? todayInSeoul()} assetId={query.asset} templateId={query.template} cardId={query.card} recurringId={query.recurring} recurringMonth={query.month} draftId={query.draft} />;
}
