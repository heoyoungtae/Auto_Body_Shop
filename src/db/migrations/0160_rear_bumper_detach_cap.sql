-- 뒷범퍼 탈부착·한 부위 탈부착 상한(대표 2026-12-21 "뒷범퍼 탈부착 국산/수입 상관없이 5만원 테일램프 포함, 한부위 탈부착비용 5만원 상한").
-- 테크베이 단가표(0091·0133과 같은 방식으로 찾음)에 2026-12-21부터 넣는다. 그 전 입고 차 견적은 그대로(소급 없음). 이미 그 코드가 있으면 건드리지 않는다.
INSERT INTO "partner_rate" ("customer_id", "code", "origin", "value_won", "effective_from", "reason")
SELECT t."customer_id", s.code, o.origin, s.won, '2026-12-21', '뒷범퍼 탈부착 5만(리어램프 포함)·한 부위 탈부착 상한 5만(대표 2026-12-21, 앱이 채움)'
FROM (
  SELECT DISTINCT pr."customer_id"
  FROM "partner_rate" pr
  JOIN "customer" c ON c."id" = pr."customer_id"
  WHERE pr."reason" LIKE '테크베이가 준 단가%' OR c."name" LIKE '%테크베이%'
) t
CROSS JOIN (VALUES ('RI-bumper:rear', 50000), ('RR-bumper:rear', 50000), ('RI-taillamp:rear', 0), ('CAP-detach', 50000)) AS s(code, won)
CROSS JOIN (VALUES ('dom'), ('imp')) AS o(origin)
WHERE NOT EXISTS (
  SELECT 1 FROM "partner_rate" x WHERE x."customer_id" = t."customer_id" AND x."code" = s.code
);
