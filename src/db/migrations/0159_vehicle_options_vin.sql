-- 차종 표 3단계(대표 2026-12-21 '3단 진행')
-- ① 수리 사양 '3코트(펄)·무광 도장'(paint3) 없앰: 3코트·무광은 색상 표 코트·광으로만 본다(운영 37대 모두 색상 표 coat=3이라 견적 등급 그대로)
UPDATE "vehicle" SET "options" = "options" - 'paint3' WHERE "options" ? 'paint3';
--> statement-breakpoint
-- ② 입고 점검 때 수리 사양을 한 번 확인한 때
ALTER TABLE "vehicle" ADD COLUMN IF NOT EXISTS "options_checked_at" timestamp with time zone;
--> statement-breakpoint
-- ③ 차대번호는 적었을 때만 겹치지 않게(비운 차는 여러 대 가능)
DROP INDEX IF EXISTS "vehicle_vin_idx";
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "vehicle_vin_uq" ON "vehicle" ("vin") WHERE "vin" IS NOT NULL;
