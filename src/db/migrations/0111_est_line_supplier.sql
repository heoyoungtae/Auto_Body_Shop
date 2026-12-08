-- 대표 2026-12-08: 자동 발주 거래처가 그때그때 달라 견적 부품 줄에서 주문 업체를 고른다. 칸만 더한다
ALTER TABLE "estimate_line" ADD COLUMN "supplier_id" uuid;
