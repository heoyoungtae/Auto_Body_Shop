-- 연료 표기를 법정(자동차 등록 연료 구분)으로(대표 2026-12-20 차종 표 2단계): 가솔린 → 휘발유, 디젤 → 경유.
-- 상품화 앱에서 받은 차는 앞으로 휘발유·경유로 들어온다(techbay.ts FUEL). 주문 사본(payload.fuel)은 받은 그대로 둔다.
UPDATE "vehicle" SET "fuel" = '휘발유' WHERE "fuel" = '가솔린';
--> statement-breakpoint
UPDATE "vehicle" SET "fuel" = '경유' WHERE "fuel" = '디젤';
