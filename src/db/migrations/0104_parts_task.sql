ALTER TABLE "work_order" ADD COLUMN "mode" text DEFAULT 'steps' NOT NULL;--> statement-breakpoint
ALTER TABLE "work_step" ADD COLUMN "part" text;--> statement-breakpoint
ALTER TABLE "work_step" ADD COLUMN "rsc_auto" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "work_step" ADD COLUMN "estimated" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE TABLE "work_step_backup" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"work_order_id" uuid NOT NULL,
	"mode" text NOT NULL,
	"rows" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
ALTER TABLE "work_step_backup" ADD CONSTRAINT "work_step_backup_work_order_id_work_order_id_fk" FOREIGN KEY ("work_order_id") REFERENCES "public"."work_order"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "work_step_backup_wo_uq" ON "work_step_backup" USING btree ("work_order_id");
