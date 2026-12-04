ALTER TABLE "repair_statement" ADD COLUMN "bill_defer_on" text;--> statement-breakpoint
ALTER TABLE "repair_statement" ADD COLUMN "bill_defer_note" text;--> statement-breakpoint
ALTER TABLE "ar_bill" ADD COLUMN "period_from" text;--> statement-breakpoint
ALTER TABLE "ar_bill" ADD COLUMN "period_to" text;
