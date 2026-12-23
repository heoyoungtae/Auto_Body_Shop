-- 4대보험 신고 보수월액 이력(대표 2026-12-23)
ALTER TABLE "staff_profile" ADD COLUMN IF NOT EXISTS "ins_bases" jsonb DEFAULT '[]'::jsonb NOT NULL;
