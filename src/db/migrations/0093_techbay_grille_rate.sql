-- 테크베이 단가표에 그릴 탈부착(RR-grille) 3만 원 채우기(대표 2026-12-04 "탈부착 단가는 30,000원").
-- 단가표를 만들 때 넣는 처음 값(techbaySeed)에는 이번에 더했고, 이미 만든 테크베이 단가표는 이 칸이 비어 있어 한 번 채운다(0091 헤드램프와 같은 방식).
-- 테크베이 단가로 시작한 단가표나 이름에 '테크베이'가 든 업체만, 그릴 탈부착 줄이 하나도 없을 때만 넣는다. 이미 만든 견적 줄은 바꾸지 않는다.
INSERT INTO "partner_rate" ("customer_id", "code", "origin", "value_won", "effective_from", "reason")
SELECT t."customer_id", 'RR-grille', o.origin, 30000, t.first_from, '그릴 탈부착 3만 원(대표 2026-12-04, 앱이 채움)'
FROM (
  SELECT pr."customer_id", min(pr."effective_from") AS first_from
  FROM "partner_rate" pr
  JOIN "customer" c ON c."id" = pr."customer_id"
  WHERE pr."reason" LIKE '테크베이가 준 단가%' OR c."name" LIKE '%테크베이%'
  GROUP BY pr."customer_id"
) t
CROSS JOIN (VALUES ('dom'), ('imp')) AS o(origin)
WHERE NOT EXISTS (
  SELECT 1 FROM "partner_rate" x WHERE x."customer_id" = t."customer_id" AND x."code" = 'RR-grille'
);
