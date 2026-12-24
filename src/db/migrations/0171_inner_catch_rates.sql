-- 테크베이 단가표에 내캐치(차 안 문 손잡이) 단가 채우기(대표 2026-12-24 50도8376 "내캐치는 트림과 묶어 탈부착 5만, 도장 5만, 국산·수입 둘 다 5만").
-- 단가표를 만들 때 넣는 처음 값(techbaySeed)에는 더했고, 이미 만든 테크베이 단가표에 이 칸이 없을 때만 한 번 넣는다(0091과 같은 방식).
INSERT INTO "partner_rate" ("customer_id", "code", "origin", "value_won", "effective_from", "reason")
SELECT t."customer_id", k.code, o.origin, 50000, t.first_from, '내캐치/트림 탈부착·내캐치 도장 5만 원(대표 2026-12-24, 앱이 채움)'
FROM (
  SELECT pr."customer_id", min(pr."effective_from") AS first_from
  FROM "partner_rate" pr
  JOIN "customer" c ON c."id" = pr."customer_id"
  WHERE pr."reason" LIKE '테크베이가 준 단가%' OR c."name" LIKE '%테크베이%'
  GROUP BY pr."customer_id"
) t
CROSS JOIN (VALUES ('SET-innercatch-trim'), ('PNT-innercatch')) AS k(code)
CROSS JOIN (VALUES ('dom'), ('imp')) AS o(origin)
WHERE NOT EXISTS (
  SELECT 1 FROM "partner_rate" x WHERE x."customer_id" = t."customer_id" AND x."code" = k.code
);
