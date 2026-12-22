import { z } from "zod";
import { expenseInputSchema } from "./expense";

// A draft is editor state, in local wall time. Empty fields survive a round trip.
// Only the ordinary expense validator may turn it into a ledger entry.
const fields = expenseInputSchema.shape;
const blank = z.literal("");
const money = fields.paidAmount.or(blank);
const date = fields.paymentDate.or(blank);
const item = fields.items.element;
const discount = item.shape.discounts.element.extend({ amount: money, name: z.string().max(100) });
export const draftExpenseSchema = z.object({
  ...fields,
  title: z.string().max(120), paidAmount: money, paymentMethod: z.string().max(80),
  paymentDate: date, useDate: date, useEnd: date.nullable(),
  paymentTimeZone: z.string().max(80).optional(), useTimeZone: z.string().max(80).optional(),
  paymentLocal: z.never().optional(), useLocal: z.never().optional(),
  ownAmount: money.nullable(), krwAmount: money.nullable(), receiptTotal: money.nullable(),
  items: z.array(item.extend({
    name: z.string().max(120), unitPrice: money, discounts: z.array(discount).max(20),
  })).max(100),
  adjustments: z.array(fields.adjustments.element.extend({
    name: z.string().max(100), amount: money,
  })).max(30),
  topup: fields.topup.unwrap().unwrap().extend({ amount: money, received: money, date }).nullable(),
});
export const sharedDraftSchema = z.object({
  id: z.uuid(), revision: z.number().int().positive(), updatedAt: z.string(),
  expense: draftExpenseSchema, issues: z.array(z.string().max(500)).max(50),
});
export type SharedDraft = z.infer<typeof sharedDraftSchema>;

// Bounded retry receipts contain no raw request contents.
export const requestReceiptSchema = z.object({
  key: z.uuid(), hash: z.string(), id: z.string(), status: z.string(),
  revision: z.number().int().optional(),
});
