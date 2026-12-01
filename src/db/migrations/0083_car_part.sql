CREATE TABLE "stock_item_fit" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"item_id" uuid NOT NULL,
	"maker" text,
	"model" text,
	"generation" text,
	"year_from" integer,
	"year_to" integer,
	"position" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "estimate_line" ADD COLUMN "stock_item_id" uuid;--> statement-breakpoint
ALTER TABLE "stock_item" ADD COLUMN "part_no" text;--> statement-breakpoint
ALTER TABLE "stock_item" ADD COLUMN "source" text;--> statement-breakpoint
ALTER TABLE "stock_item" ADD COLUMN "fit_scope" text;--> statement-breakpoint
ALTER TABLE "stock_item" ADD COLUMN "needs_review" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "stock_item_fit" ADD CONSTRAINT "stock_item_fit_item_id_stock_item_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."stock_item"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "stock_item_fit_item_idx" ON "stock_item_fit" USING btree ("item_id");--> statement-breakpoint
CREATE INDEX "stock_item_fit_model_idx" ON "stock_item_fit" USING btree ("model");--> statement-breakpoint
CREATE INDEX "stock_item_part_no_idx" ON "stock_item" USING btree ("part_no");