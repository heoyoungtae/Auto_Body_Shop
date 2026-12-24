-- 견적 자동 규칙·단가 고침(대표 2026-12-24, 12월 예비견적↔최종견적 대조 뒤 '1~6 진행').
-- 1) 테크베이 단가표: 사이드미러 도장 국산 5만·수입 6만(대표 2026-12-24, 2026-12-24 입고부터, 소급 없음). 그날 값이 이미 있으면 건드리지 않는다
INSERT INTO "partner_rate" ("customer_id", "code", "origin", "value_won", "effective_from", "reason")
SELECT t."customer_id", 'PNT-mirror', o.origin, o.won, '2026-12-24', '사이드미러 도장 국산 5만·수입 6만(대표 2026-12-24, 앱이 채움)'
FROM (
  SELECT DISTINCT pr."customer_id"
  FROM "partner_rate" pr
  JOIN "customer" c ON c."id" = pr."customer_id"
  WHERE pr."reason" LIKE '테크베이가 준 단가%' OR c."name" LIKE '%테크베이%'
) t
CROSS JOIN (VALUES ('dom', 50000), ('imp', 60000)) AS o(origin, won)
WHERE NOT EXISTS (
  SELECT 1 FROM "partner_rate" x WHERE x."customer_id" = t."customer_id" AND x."code" = 'PNT-mirror' AND x."origin" = o.origin AND x."effective_from" >= '2026-12-24'
);
--> statement-breakpoint
-- 2) 탈부착 세트 '사이드미러/트림' 5만(국산·수입 같은 값, 0133과 같은 방식: 그 코드가 없을 때만, 단가표 첫 날부터)
INSERT INTO "partner_rate" ("customer_id", "code", "origin", "value_won", "effective_from", "reason")
SELECT t."customer_id", 'SET-mirror-trim', o.origin, 50000, t.first_from, '사이드미러/트림 탈부착 세트(대표 2026-12-24, 국산·수입 같은 값, 앱이 채움)'
FROM (
  SELECT pr."customer_id", min(pr."effective_from") AS first_from
  FROM "partner_rate" pr
  JOIN "customer" c ON c."id" = pr."customer_id"
  WHERE pr."reason" LIKE '테크베이가 준 단가%' OR c."name" LIKE '%테크베이%'
  GROUP BY pr."customer_id"
) t
CROSS JOIN (VALUES ('dom'), ('imp')) AS o(origin)
WHERE NOT EXISTS (
  SELECT 1 FROM "partner_rate" x WHERE x."customer_id" = t."customer_id" AND x."code" = 'SET-mirror-trim'
);
--> statement-breakpoint
-- 3) 저장해 쓰는 견적 자동 규칙(운영): 앞펜더 → 앞범퍼, 운전석 뒤펜더 → 뒷범퍼를 뺀다(처음 값 그대로인 규칙만, 대표가 고친 규칙은 그대로)
UPDATE "app_config"
SET "data" = jsonb_set("data", '{rules}', (
    SELECT jsonb_agg(
      CASE
        WHEN e->>'id' = 'd1' AND e->'detach' = '["l_headlamp", "f_bumper"]'::jsonb THEN jsonb_set(e, '{detach}', '["l_headlamp"]'::jsonb)
        WHEN e->>'id' = 'd2' AND e->'detach' = '["r_headlamp", "f_bumper"]'::jsonb THEN jsonb_set(e, '{detach}', '["r_headlamp"]'::jsonb)
        WHEN e->>'id' = 'd3' AND e->'detach' = '["l_taillamp", "r_bumper"]'::jsonb THEN jsonb_set(e, '{detach}', '["l_taillamp"]'::jsonb)
        WHEN e->>'id' = 'd4' AND e->'detach' = '["r_taillamp", "r_bumper"]'::jsonb THEN jsonb_set(e, '{detach}', '["r_taillamp"]'::jsonb)
        ELSE e
      END ORDER BY ord)
    FROM jsonb_array_elements("data"->'rules') WITH ORDINALITY AS t(e, ord)
  )),
  "updated_at" = now()
WHERE "key" = 'estimate.also_detach'
  AND jsonb_typeof("data"->'rules') = 'array'
  AND jsonb_array_length("data"->'rules') > 0;
--> statement-breakpoint
-- 4) 새 처음 규칙 넷: 사이드미러 도장 → 사이드미러/트림 세트, 범퍼 가니시·클래딩·스키드만 고쳐도 → 그 범퍼 탈부착(같은 id가 하나라도 있으면 건드리지 않음)
UPDATE "app_config"
SET "data" = jsonb_set("data", '{rules}', ("data"->'rules') || '[
  {"id":"d11","paint":"l_mirror","detach":[],"spot":true,"on":true,"when":["partial","paint"],"items":[{"code":"SET-mirror-trim","name":"사이드미러/트림 탈부착","cat":"detach","won":0}]},
  {"id":"d12","paint":"r_mirror","detach":[],"spot":true,"on":true,"when":["partial","paint"],"items":[{"code":"SET-mirror-trim","name":"사이드미러/트림 탈부착","cat":"detach","won":0}]},
  {"id":"d13","paint":"f_bumper","detach":["f_bumper"],"spot":true,"on":true,"when":["partial","paint","replace","detach"],"subs":["가니시","가니쉬","클래딩","스키드"]},
  {"id":"d14","paint":"r_bumper","detach":["r_bumper"],"spot":true,"on":true,"when":["partial","paint","replace","detach"],"subs":["가니시","가니쉬","클래딩","스키드"]}
]'::jsonb),
"updated_at" = now()
WHERE "key" = 'estimate.also_detach'
  AND jsonb_typeof("data"->'rules') = 'array'
  AND NOT EXISTS (
    SELECT 1 FROM jsonb_array_elements("data"->'rules') e WHERE e->>'id' IN ('d11', 'd12', 'd13', 'd14')
  );
--> statement-breakpoint
-- 5) 작은 부품 낱말(설정 › 견적 기준 › 계산 비율)에 '휠하우스커버'를 더한다(휠하우스 커버·휠가이드는 펜더 판이 아니라 그 부품만)
UPDATE "app_config"
SET "data" = jsonb_set("data", '{calc,moldingWords}', ("data"->'calc'->'moldingWords') || '["휠하우스커버"]'::jsonb),
  "updated_at" = now()
WHERE "key" = 'estimate.basis'
  AND jsonb_typeof("data"->'calc'->'moldingWords') = 'array'
  AND NOT ("data"->'calc'->'moldingWords') @> '["휠하우스커버"]'::jsonb;
