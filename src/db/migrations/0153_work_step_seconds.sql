-- 공정 칸 작업 시간 초 단위(대표 2026-12-20 "반올림이 아니라 초단위까지 계산하라"). 값은 새 버전 뒤 한 번 다시 재기(RECALC v7)가 채운다
ALTER TABLE "work_step" ADD COLUMN IF NOT EXISTS "actual_seconds" integer;
