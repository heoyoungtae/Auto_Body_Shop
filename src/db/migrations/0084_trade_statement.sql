ALTER TABLE "customer" ADD COLUMN "trade_from" text;--> statement-breakpoint
ALTER TABLE "customer" ADD COLUMN "trade_to" text;--> statement-breakpoint
ALTER TABLE "customer" ADD COLUMN "trade_kind" text;--> statement-breakpoint
ALTER TABLE "repair_statement" ADD COLUMN "trade_work" text;