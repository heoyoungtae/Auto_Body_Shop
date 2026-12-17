-- 업체(주 거래 업체)가 빈 품목을 그 품목을 마지막으로 산 발주서의 매입처로 한 번 채운다(대표 2026-12-17 "그럼 고쳐라").
-- 품목에 잇기·자동 연결로 생긴 품목은 발주서 매입처를 넘겨받지 않아 업체 칸이 비어 있었다. 취소 발주서·거래 멈춘 업체는 쓰지 않는다.
UPDATE "stock_item" i SET "supplier_id" = x."supplier_id"
FROM (
  SELECT DISTINCT ON (l."stock_item_id") l."stock_item_id", o."supplier_id"
  FROM "purchase_line" l
  JOIN "purchase_order" o ON o."id" = l."order_id"
  JOIN "supplier" s ON s."id" = o."supplier_id"
  WHERE l."stock_item_id" IS NOT NULL AND o."status" <> 'cancelled' AND s."status" NOT IN ('stopped', 'rejected')
  ORDER BY l."stock_item_id", o."created_at" DESC
) x
WHERE i."id" = x."stock_item_id" AND i."supplier_id" IS NULL;
