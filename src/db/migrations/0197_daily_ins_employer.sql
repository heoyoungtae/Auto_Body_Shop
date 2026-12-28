-- 일용직 회사 몫 고용·산재보험(대표 2026-12-28 일용직 임금 회계 반영)
ALTER TABLE "daily_work" ADD COLUMN IF NOT EXISTS "ins_employer" integer;
--> statement-breakpoint
ALTER TABLE "daily_work" ADD COLUMN IF NOT EXISTS "pay_method" text DEFAULT 'transfer' NOT NULL;
