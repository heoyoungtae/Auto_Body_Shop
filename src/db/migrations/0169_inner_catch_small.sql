-- 내캐치(차 안 문 손잡이)를 작은 부품(몰딩 공임)으로(대표 2026-12-24 50도8376 '도어 내캐치 도장면 까짐 - 복원').
-- 운영은 견적 기준 › 계산 비율 '몰딩 낱말'이 저장돼 있어 기본값이 닿지 않으므로 저장된 목록에 없으면 더한다. 다른 값은 그대로
UPDATE "app_config"
SET "data" = jsonb_set("data", '{calc,moldingWords}', ("data"->'calc'->'moldingWords') || '["내캐치"]'::jsonb)
WHERE "key" = 'estimate.basis'
  AND jsonb_typeof("data"->'calc'->'moldingWords') = 'array'
  AND NOT ("data"->'calc'->'moldingWords') ? '내캐치';
