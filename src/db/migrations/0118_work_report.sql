-- 대표 2026-12-10: 작업장 태블릿·휴대폰 결과보고서(상품화 앱 모양). 수리 건마다 한 장
CREATE TABLE "work_report" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"repair_order_id" uuid NOT NULL REFERENCES "repair_order"("id"),
	"items" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"sp_state" text,
	"sp_note" text,
	"sp_at" timestamp with time zone,
	"updated_by" uuid REFERENCES "app_user"("id"),
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "work_report_ro_uq" ON "work_report" USING btree ("repair_order_id");
