CREATE TABLE "ap_bill" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"supplier_id" uuid NOT NULL,
	"bill_no" text,
	"billed_on" text NOT NULL,
	"period_from" text NOT NULL,
	"period_to" text NOT NULL,
	"amount_won" integer NOT NULL,
	"our_won" integer NOT NULL,
	"diff_note" text,
	"files" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"checked_by" uuid NOT NULL,
	"checked_at" timestamp with time zone NOT NULL,
	"cancelled_at" timestamp with time zone,
	"cancel_note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
ALTER TABLE "ap_bill" ADD CONSTRAINT "ap_bill_supplier_id_supplier_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."supplier"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ap_bill" ADD CONSTRAINT "ap_bill_checked_by_app_user_id_fk" FOREIGN KEY ("checked_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ap_bill_supplier_idx" ON "ap_bill" USING btree ("supplier_id");--> statement-breakpoint
ALTER TABLE "payable" ADD COLUMN "ap_bill_id" uuid;--> statement-breakpoint
ALTER TABLE "payable" ADD CONSTRAINT "payable_ap_bill_id_ap_bill_id_fk" FOREIGN KEY ("ap_bill_id") REFERENCES "public"."ap_bill"("id") ON DELETE no action ON UPDATE no action;
