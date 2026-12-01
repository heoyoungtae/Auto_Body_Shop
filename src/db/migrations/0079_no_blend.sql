-- 도장 블렌딩(옆 판 번지게 칠하기)은 하지 않는다(대표 2026-12-01). 개업 전이라 시연 기록만 옮긴다.
-- 쓰는 중(draft)인 견적의 블렌딩 줄만 지운다. 검토·발급이 끝난 견적은 발급한 문서 그대로 둔다.
DELETE FROM "estimate_line" WHERE "labor_code" IN ('BLEND', 'MAT-blend')
  AND "estimate_id" IN (SELECT "id" FROM "estimate" WHERE "status" = 'draft');--> statement-breakpoint
-- 그 견적 합계를 다시 계산한다(estimate-rules totals 와 같은 식: 부가세 = 합계/10 반올림)
UPDATE "estimate" e SET
  "parts_won" = s.parts,
  "labor_won" = s.labor,
  "vat_won" = ROUND((s.parts + s.labor) / 10.0),
  "total_won" = s.parts + s.labor + ROUND((s.parts + s.labor) / 10.0)
FROM (
  SELECT e2."id", COALESCE(SUM(l."qty" * l."unit_won"), 0) AS parts, COALESCE(SUM(l."labor_won"), 0) AS labor
  FROM "estimate" e2 LEFT JOIN "estimate_line" l ON l."estimate_id" = e2."id"
  WHERE e2."status" = 'draft'
  GROUP BY e2."id"
) s
WHERE e."id" = s."id";--> statement-breakpoint
-- 견적 고르기에서 숨긴 목록에 남은 블렌딩 코드도 치운다(기준표에서 없어진 코드)
UPDATE "app_config" SET "data" = (
  SELECT COALESCE(jsonb_agg(x), '[]'::jsonb) FROM jsonb_array_elements("data") x WHERE x #>> '{}' NOT IN ('BLEND', 'MAT-blend')
) WHERE "key" = 'labor_hidden' AND jsonb_typeof("data") = 'array';
