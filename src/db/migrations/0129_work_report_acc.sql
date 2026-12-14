ALTER TABLE "work_report" ADD COLUMN IF NOT EXISTS "acc" jsonb;--> statement-breakpoint
ALTER TABLE "work_report" ADD COLUMN IF NOT EXISTS "acc_seen" jsonb;
