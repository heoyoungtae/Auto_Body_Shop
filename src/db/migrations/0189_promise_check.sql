-- 약속 점검(대표 2026-12-25): 늘 지켜져야 할 약속에 어긋난 것을 매일 새벽 모은다. 새로 생긴 것은 개발자 Q&A 로 자동으로 묻는다.
CREATE TABLE IF NOT EXISTS "promise_finding" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"check" text NOT NULL,
	"target" text NOT NULL,
	"label" text NOT NULL,
	"detail" text NOT NULL,
	"href" text,
	"first_seen" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp with time zone,
	"question_id" uuid
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "promise_finding_open_idx" ON "promise_finding" USING btree ("check","target");
--> statement-breakpoint
-- 앱이 스스로 개발자에게 묻는 질문은 묻는 직원이 없다(개발자만 봄)
ALTER TABLE "staff_question" ALTER COLUMN "asker_id" DROP NOT NULL;
