CREATE TABLE "trade_doc" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"doc_no" text NOT NULL,
	"customer_id" uuid NOT NULL,
	"trade_on" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "trade_doc" ADD CONSTRAINT "trade_doc_customer_id_customer_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customer"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "trade_doc_no_uq" ON "trade_doc" USING btree ("doc_no");--> statement-breakpoint
CREATE UNIQUE INDEX "trade_doc_day_uq" ON "trade_doc" USING btree ("customer_id","trade_on");--> statement-breakpoint
ALTER TABLE "repair_statement" ADD COLUMN "trade_doc_id" uuid;--> statement-breakpoint
ALTER TABLE "customer" ADD COLUMN "bill_period" text;--> statement-breakpoint
ALTER TABLE "customer" ADD COLUMN "trade_form" text;--> statement-breakpoint
UPDATE "customer" SET "trade_form" = 'techbay' WHERE "portal" = 'techbay';
