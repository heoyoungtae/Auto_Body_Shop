CREATE TABLE "rsc_log" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"rsc_id" integer NOT NULL,
	"rsc_vehicle_id" integer NOT NULL,
	"plate" text NOT NULL,
	"repair_order_id" uuid,
	"part_id" integer,
	"part_name" text,
	"rsc_task_id" integer,
	"task" text,
	"event" text NOT NULL,
	"worker" text,
	"auto" boolean DEFAULT false NOT NULL,
	"from_loc" text,
	"to_loc" text,
	"at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
ALTER TABLE "rsc_log" ADD CONSTRAINT "rsc_log_repair_order_id_repair_order_id_fk" FOREIGN KEY ("repair_order_id") REFERENCES "public"."repair_order"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "rsc_log_uq" ON "rsc_log" USING btree ("kind","rsc_id");--> statement-breakpoint
CREATE INDEX "rsc_log_ro_idx" ON "rsc_log" USING btree ("repair_order_id");--> statement-breakpoint
CREATE INDEX "rsc_log_at_idx" ON "rsc_log" USING btree ("at");
--> statement-breakpoint
ALTER TABLE "work_step" ADD COLUMN "app_record" jsonb;
