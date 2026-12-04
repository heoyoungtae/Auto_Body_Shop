ALTER TABLE "trade_doc" ADD COLUMN "confirmed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "trade_doc" ADD COLUMN "rev" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "trade_doc" ADD COLUMN "rev_note" text;--> statement-breakpoint
ALTER TABLE "trade_doc" ADD COLUMN "revised_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "trade_doc" ADD COLUMN "sent_on" text;--> statement-breakpoint
ALTER TABLE "trade_doc" ADD COLUMN "sent_rev" integer;
