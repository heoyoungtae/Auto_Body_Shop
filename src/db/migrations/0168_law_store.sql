-- 법령 원문 자동 갱신(대표 2026-12-23): 법령 판·근거 조문 저장. 앱이 저절로 쓰는 시스템 표라 실시간 반영 트리거는 붙이지 않는다
CREATE TABLE IF NOT EXISTS "law_version" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"law" text NOT NULL,
	"mst" text NOT NULL,
	"promulgated" text DEFAULT '' NOT NULL,
	"effective" text DEFAULT '' NOT NULL,
	"kind" text DEFAULT '' NOT NULL,
	"reason" text DEFAULT '' NOT NULL,
	"old_new" jsonb,
	"changed_jos" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"first" boolean DEFAULT false NOT NULL,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL,
	"acked_by" uuid REFERENCES "app_user"("id"),
	"acked_at" timestamp with time zone
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "law_version_uq" ON "law_version" USING btree ("law","mst");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "law_article" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"version_id" uuid NOT NULL REFERENCES "law_version"("id") ON DELETE cascade,
	"jo" text NOT NULL,
	"title" text DEFAULT '' NOT NULL,
	"body" text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "law_article_uq" ON "law_article" USING btree ("version_id","jo");
