-- 탈부착 세트·도어 도장 규칙·포터 앞범퍼 규칙(대표 2026-12-16 "캐치+트림+미러 탈부착 5만원, 캐치+트림 탈부착 3만원", "기본 항목으로", "수입차도 동일단가").
-- 1) 이미 만든 테크베이 단가표에 세트 두 가지 단가를 채운다(0091과 같은 방식: 테크베이 단가로 시작했거나 이름에 '테크베이'가 든 업체, 그 코드가 없을 때만).
INSERT INTO "partner_rate" ("customer_id", "code", "origin", "value_won", "effective_from", "reason")
SELECT t."customer_id", s.code, o.origin, s.won, t.first_from, '탈부착 세트(대표 2026-12-16, 국산·수입 같은 값, 앱이 채움)'
FROM (
  SELECT pr."customer_id", min(pr."effective_from") AS first_from
  FROM "partner_rate" pr
  JOIN "customer" c ON c."id" = pr."customer_id"
  WHERE pr."reason" LIKE '테크베이가 준 단가%' OR c."name" LIKE '%테크베이%'
  GROUP BY pr."customer_id"
) t
CROSS JOIN (VALUES ('SET-catch-trim', 30000), ('SET-catch-trim-mirror', 50000)) AS s(code, won)
CROSS JOIN (VALUES ('dom'), ('imp')) AS o(origin)
WHERE NOT EXISTS (
  SELECT 1 FROM "partner_rate" x WHERE x."customer_id" = t."customer_id" AND x."code" = s.code
);
--> statement-breakpoint
-- 2) 견적 자동 규칙을 이미 저장해 쓰는 곳(운영)에는 새 처음 규칙 다섯을 뒤에 더한다(같은 id가 하나라도 있으면 건드리지 않음).
--    저장한 적이 없으면 앱의 처음 규칙(DEFAULT_DETACH_RULES)에 이미 들어 있다.
UPDATE "app_config"
SET "data" = jsonb_set("data", '{rules}', ("data"->'rules') || '[
  {"id":"d6","paint":"l_f_door","detach":[],"spot":true,"on":true,"when":["partial","paint"],"items":[{"code":"SET-catch-trim-mirror","name":"캐치+트림+미러 탈부착","cat":"detach","won":0}]},
  {"id":"d7","paint":"r_f_door","detach":[],"spot":true,"on":true,"when":["partial","paint"],"items":[{"code":"SET-catch-trim-mirror","name":"캐치+트림+미러 탈부착","cat":"detach","won":0}]},
  {"id":"d8","paint":"l_r_door","detach":[],"spot":true,"on":true,"when":["partial","paint"],"items":[{"code":"SET-catch-trim","name":"캐치+트림 탈부착","cat":"detach","won":0}]},
  {"id":"d9","paint":"r_r_door","detach":[],"spot":true,"on":true,"when":["partial","paint"],"items":[{"code":"SET-catch-trim","name":"캐치+트림 탈부착","cat":"detach","won":0}]},
  {"id":"d10","paint":"f_bumper","detach":["l_headlamp","r_headlamp"],"spot":true,"on":true,"models":["포터"]}
]'::jsonb),
"updated_at" = now()
WHERE "key" = 'estimate.also_detach'
  AND jsonb_typeof("data"->'rules') = 'array'
  AND NOT EXISTS (
    SELECT 1 FROM jsonb_array_elements("data"->'rules') e WHERE e->>'id' IN ('d6', 'd7', 'd8', 'd9', 'd10')
  );
