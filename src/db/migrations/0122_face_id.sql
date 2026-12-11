-- 작업장 태블릿 얼굴 인식 본인 확인(대표 2026-12-11). 동의·특징값(암호화, 사진 아님)·시범 기록
ALTER TABLE "app_user" ADD COLUMN "face_consent_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "app_user" ADD COLUMN "face_desc_enc" text;
--> statement-breakpoint
ALTER TABLE "app_user" ADD COLUMN "face_enrolled_at" timestamp with time zone;
--> statement-breakpoint
CREATE TABLE "face_try" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL REFERENCES "app_user"("id"),
	"kind" text NOT NULL,
	"ok" boolean NOT NULL,
	"ms" integer,
	"dist" integer,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "face_try_user_at_idx" ON "face_try" USING btree ("user_id","at");
