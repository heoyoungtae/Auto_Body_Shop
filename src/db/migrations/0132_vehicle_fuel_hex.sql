-- 상품화 앱 차량 정보 받기(대표 2026-12-15): 연료·색 값(색 원) 칸
ALTER TABLE "vehicle" ADD COLUMN IF NOT EXISTS "fuel" text;
--> statement-breakpoint
ALTER TABLE "vehicle" ADD COLUMN IF NOT EXISTS "color_hex" jsonb;
