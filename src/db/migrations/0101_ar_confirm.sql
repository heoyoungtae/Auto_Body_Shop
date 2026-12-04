ALTER TABLE "customer" ADD COLUMN "confirm_by" text;--> statement-breakpoint
CREATE TABLE "ar_confirm" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"customer_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"doc_id" uuid NOT NULL,
	"doc_rev" integer DEFAULT 0 NOT NULL,
	"token_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"via" text DEFAULT 'share' NOT NULL,
	"sent_ok" boolean,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"opened_at" timestamp with time zone,
	"answered_at" timestamp with time zone,
	"answer" text,
	"answer_name" text,
	"answer_note" text,
	"answer_ip" text
);--> statement-breakpoint
ALTER TABLE "ar_confirm" ADD CONSTRAINT "ar_confirm_customer_id_customer_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customer"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ar_confirm" ADD CONSTRAINT "ar_confirm_created_by_app_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "ar_confirm_token_uq" ON "ar_confirm" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "ar_confirm_doc_idx" ON "ar_confirm" USING btree ("kind","doc_id");
