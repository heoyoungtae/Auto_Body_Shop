CREATE TABLE "partner_rate" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"customer_id" uuid NOT NULL,
	"code" text NOT NULL,
	"origin" text NOT NULL,
	"value_won" integer,
	"effective_from" text NOT NULL,
	"reason" text NOT NULL,
	"changed_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "estimate" ADD COLUMN "rate_label" text;--> statement-breakpoint
ALTER TABLE "estimate" ADD COLUMN "rate_customer_id" uuid;--> statement-breakpoint
ALTER TABLE "estimate" ADD COLUMN "rate_on" text;--> statement-breakpoint
ALTER TABLE "estimate" ADD COLUMN "origin" text;--> statement-breakpoint
ALTER TABLE "partner_rate" ADD CONSTRAINT "partner_rate_customer_id_customer_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customer"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "partner_rate" ADD CONSTRAINT "partner_rate_changed_by_app_user_id_fk" FOREIGN KEY ("changed_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "partner_rate_customer_idx" ON "partner_rate" USING btree ("customer_id","code");--> statement-breakpoint
ALTER TABLE "estimate" ADD CONSTRAINT "estimate_rate_customer_id_customer_id_fk" FOREIGN KEY ("rate_customer_id") REFERENCES "public"."customer"("id") ON DELETE no action ON UPDATE no action;