-- 대표 2026-12-09: 판금 단계(테크베이 판금 가이드라인)를 견적 판금 줄에서 고른다. 진단 줄에 단계·협의 금액을 둬 다시 계산해도 남게 함.
-- 판금 사진 판독(시험) 메뉴를 지워 그 설정·기록도 지운다.
ALTER TABLE "ro_damage" ADD COLUMN IF NOT EXISTS "sheet_grade" text;--> statement-breakpoint
ALTER TABLE "ro_damage" ADD COLUMN IF NOT EXISTS "sheet_won" integer;--> statement-breakpoint
DELETE FROM "app_config" WHERE "key" IN ('sheet.lab', 'sheet.lab.runs');
