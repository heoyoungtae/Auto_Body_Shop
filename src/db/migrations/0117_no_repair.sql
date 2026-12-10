-- 대표 2026-12-10: 부품비 과다 등으로 수리 없이 출고. 칸만 더한다(작업 지시서 상태 cancelled 는 글자 칸이라 바꿀 것 없음)
ALTER TABLE "repair_order" ADD COLUMN "no_repair" jsonb;
