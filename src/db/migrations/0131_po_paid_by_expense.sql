-- 거래보고로 지난 매입 넣기(대표 2026-12-15): 이미 지출 결의로 낸 날짜의 발주서는 낼 돈(채무)을 만들지 않는다
ALTER TABLE "purchase_order" ADD COLUMN IF NOT EXISTS "paid_by_expense_id" uuid;
