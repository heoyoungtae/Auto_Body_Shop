-- 우리 앱만 칸(대표 2026-12-14 "실제 공정 우리 앱 칸만 관제엔 안 보내기"): 테크베이 차인데 관제에 없는 칸 중
-- 견적에 그 작업 이름으로 적힌 줄이 있는 칸은 지우지 않고 남긴다. 시작·끝은 우리 앱에만 적고 관제로 보내지 않는다.
ALTER TABLE "work_step" ADD COLUMN IF NOT EXISTS "rsc_local" boolean NOT NULL DEFAULT false;
