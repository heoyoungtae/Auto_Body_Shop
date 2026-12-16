-- 탈부착 세트 이름의 '+'를 '/'로(대표 2026-12-16 "캐치+트림+미러를 캐치/트림/미러로, 다른 세트도 마찬가지").
-- 1) 견적 자동 규칙에 저장된 세트 항목 이름
UPDATE "app_config"
SET "data" = jsonb_set("data", '{rules}', (
  SELECT jsonb_agg(
    CASE WHEN jsonb_typeof(r -> 'items') = 'array' THEN jsonb_set(r, '{items}', (
      SELECT jsonb_agg(CASE WHEN i ->> 'code' LIKE 'SET-%' THEN jsonb_set(i, '{name}', to_jsonb(replace(i ->> 'name', '+', '/'))) ELSE i END ORDER BY n)
      FROM jsonb_array_elements(r -> 'items') WITH ORDINALITY AS x(i, n)
    )) ELSE r END ORDER BY m)
  FROM jsonb_array_elements("data" -> 'rules') WITH ORDINALITY AS y(r, m)
)),
"updated_at" = now()
WHERE "key" = 'estimate.also_detach' AND jsonb_typeof("data" -> 'rules') = 'array' AND jsonb_array_length("data" -> 'rules') > 0 AND ("data" -> 'rules')::text LIKE '%SET-%';
--> statement-breakpoint
-- 2) 아직 작성 중(draft)인 견적의 세트 줄 이름. 고객·업체에 낸 견적·명세서는 그대로 둔다.
UPDATE "estimate_line" l
SET "name" = replace(l."name", '+', '/')
FROM "estimate" e
WHERE l."estimate_id" = e."id" AND e."status" = 'draft' AND l."labor_code" LIKE 'SET-%' AND l."name" LIKE '%+%';
