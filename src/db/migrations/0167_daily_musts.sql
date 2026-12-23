-- 일용근로자 꼭 할 일(대표 2026-12-23): 근로계약서 서명·외국인 체류자격 확인
ALTER TABLE "daily_worker" ADD COLUMN IF NOT EXISTS "foreigner" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "daily_worker" ADD COLUMN IF NOT EXISTS "stay_checked_on" text;
--> statement-breakpoint
ALTER TABLE "daily_worker" ADD COLUMN IF NOT EXISTS "contract_signed_on" text;
