-- 대표 2026-12-09: 결과보고서 사진 찍은 시각(저장 때 EXIF 를 지우므로 그 전에 읽어 둠)·직원이 고친 공정
CREATE TABLE IF NOT EXISTS "photo_meta" (
	"path" text PRIMARY KEY NOT NULL,
	"taken_at" timestamp with time zone,
	"got_at" timestamp with time zone DEFAULT now() NOT NULL,
	"src" text NOT NULL,
	"stage" text,
	"stage_by" uuid REFERENCES "app_user"("id"),
	"stage_at" timestamp with time zone
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "photo_meta_taken_idx" ON "photo_meta" USING btree ("taken_at");
