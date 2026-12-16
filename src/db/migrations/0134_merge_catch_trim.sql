-- 업체 전용 '외캐치·트림 같이 탈부착'을 기본 항목 '탈부착(세트) 캐치+트림'으로 합친다(대표 2026-12-16 "중복 아닌가?" → "진행").
-- 뜻·금액(3만, 국산=수입)이 같다. 지난 견적 줄은 이름·금액 그대로 두고 공임 코드만 세트로 바꿔, 배운 것·규칙이 같은 항목으로 본다.
-- 1) 지난 견적 줄의 코드
UPDATE "estimate_line" l
SET "labor_code" = 'SET-catch-trim'
FROM "estimate" e, "app_config" c, jsonb_each(c."data") AS t(cid, cfg), jsonb_array_elements(COALESCE(t.cfg -> 'items', '[]'::jsonb)) AS it
WHERE c."key" = 'partner_rates'
  AND it ->> 'name' = '외캐치·트림 같이 탈부착'
  AND l."estimate_id" = e."id"
  AND e."rate_customer_id"::text = t.cid
  AND l."labor_code" = it ->> 'code';
--> statement-breakpoint
-- 2) 견적 자동 규칙(견적에서 '＋규칙으로' 만든 줄)의 그 항목 → 세트
UPDATE "app_config"
SET "data" = jsonb_set("data", '{rules}', (
  SELECT jsonb_agg(
    CASE WHEN jsonb_typeof(r -> 'items') = 'array' THEN jsonb_set(r, '{items}', (
      SELECT jsonb_agg(CASE WHEN i ->> 'name' = '외캐치·트림 같이 탈부착' THEN i || '{"code":"SET-catch-trim","name":"캐치+트림 탈부착"}'::jsonb ELSE i END ORDER BY n)
      FROM jsonb_array_elements(r -> 'items') WITH ORDINALITY AS x(i, n)
    )) ELSE r END ORDER BY m)
  FROM jsonb_array_elements("data" -> 'rules') WITH ORDINALITY AS y(r, m)
)),
"updated_at" = now()
WHERE "key" = 'estimate.also_detach' AND jsonb_typeof("data" -> 'rules') = 'array' AND jsonb_array_length("data" -> 'rules') > 0 AND ("data" -> 'rules')::text LIKE '%외캐치·트림 같이 탈부착%';
--> statement-breakpoint
-- 3) 업체 단가표의 업체 전용 항목에서 뺀다(단가 기록은 이력으로 남음)
UPDATE "app_config"
SET "data" = (
  SELECT jsonb_object_agg(t.cid, CASE WHEN t.cfg ? 'items' THEN jsonb_set(t.cfg, '{items}', COALESCE((
    SELECT jsonb_agg(it ORDER BY n) FROM jsonb_array_elements(t.cfg -> 'items') WITH ORDINALITY AS x(it, n) WHERE it ->> 'name' <> '외캐치·트림 같이 탈부착'
  ), '[]'::jsonb)) ELSE t.cfg END)
  FROM jsonb_each("data") AS t(cid, cfg)
),
"updated_at" = now()
WHERE "key" = 'partner_rates' AND jsonb_typeof("data") = 'object' AND "data"::text LIKE '%외캐치·트림 같이 탈부착%';
