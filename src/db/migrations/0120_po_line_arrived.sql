-- 발주 줄 '도착'(대표 2026-12-10 "부품 칸 끝 = 부품 입고로 본다", 결정: 작업자 끝은 도착만, 입고 검수는 사무실).
-- 작업자가 태블릿·휴대폰에서 부품 칸 '끝'을 누른 때·누른 사람. 대기로 되돌리면 비운다
ALTER TABLE "purchase_line" ADD COLUMN "arrived_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "purchase_line" ADD COLUMN "arrived_by" uuid;
