-- 모든 품목의 유효기간 관리를 끈다(대표 2026-12-16 "품목의 유효기간 관리를 모두 끈다").
-- 남은 로트는 지우지 않고 수량만 0으로 둬서(기록은 남김) 유효기간 알림·재고현황 임박 목록에 더는 안 나오게 한다. 품목 수량(stock_item.qty)은 그대로다.
UPDATE "stock_lot" SET "qty" = 0 WHERE "qty" > 0;
--> statement-breakpoint
UPDATE "stock_item" SET "expiry_tracked" = false WHERE "expiry_tracked" = true;
