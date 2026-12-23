-- 직원 Q&A(대표 2026-12-23): 직원이 묻고 Claude 가 답한다(설정 › 직원 Q&A 에서 답 등록 방식·Claude 열쇠)
CREATE TABLE IF NOT EXISTS "staff_question" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"doc_no" text NOT NULL,
	"asker_id" uuid NOT NULL REFERENCES "app_user"("id"),
	"topic" text DEFAULT '앱 사용법' NOT NULL,
	"title" text NOT NULL,
	"body" text NOT NULL,
	"screen" text,
	"photos" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"urgent" boolean DEFAULT false NOT NULL,
	"error_refs" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"parent_id" uuid,
	"status" text DEFAULT 'waiting' NOT NULL,
	"draft" text,
	"draft_basis" text,
	"draft_at" timestamp with time zone,
	"claude_note" text,
	"answer" text,
	"answer_basis" text,
	"answer_source" text,
	"answered_by" uuid REFERENCES "app_user"("id"),
	"answered_at" timestamp with time zone,
	"shared" boolean DEFAULT false NOT NULL,
	"helpful" boolean,
	"closed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "staff_question_no_uq" ON "staff_question" USING btree ("doc_no");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "staff_question_status_idx" ON "staff_question" USING btree ("status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "staff_question_asker_idx" ON "staff_question" USING btree ("asker_id");
--> statement-breakpoint
CREATE TRIGGER "staff_question_live" AFTER INSERT OR UPDATE OR DELETE ON "staff_question" FOR EACH ROW EXECUTE FUNCTION live_notify_any();
