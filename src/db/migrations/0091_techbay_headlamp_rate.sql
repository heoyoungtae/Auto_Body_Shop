-- 테크베이 단가표에 헤드램프 탈부착(RI-headlamp) 3만 원 채우기(대표 2026-12-04 "한쪽이든 양쪽이든 3만원").
-- 단가표를 만들 때 넣는 처음 값(techbaySeed)에는 이번에 더했고, 이미 만든 테크베이 단가표는 이 칸이 비어 있어 한 번 채운다.
-- 테크베이 단가로 시작한 단가표(사유 '테크베이가 준 단가…')나 이름에 '테크베이'가 든 업체만, 헤드램프 탈부착 줄이 하나도 없을 때만 넣는다.
-- 시행일은 그 업체 단가표의 첫 시행일(이미 입고한 차도 다음 견적부터 쓰이게). 이력(사유)에 남고, 바꾸려면 업체 단가표에서 고친다.
INSERT INTO "partner_rate" ("customer_id", "code", "origin", "value_won", "effective_from", "reason")
SELECT t."customer_id", 'RI-headlamp', o.origin, 30000, t.first_from, '헤드램프 탈부착 한쪽이든 양쪽이든 3만 원(대표 2026-12-04, 앱이 채움)'
FROM (
  SELECT pr."customer_id", min(pr."effective_from") AS first_from
  FROM "partner_rate" pr
  JOIN "customer" c ON c."id" = pr."customer_id"
  WHERE pr."reason" LIKE '테크베이가 준 단가%' OR c."name" LIKE '%테크베이%'
  GROUP BY pr."customer_id"
) t
CROSS JOIN (VALUES ('dom'), ('imp')) AS o(origin)
WHERE NOT EXISTS (
  SELECT 1 FROM "partner_rate" x WHERE x."customer_id" = t."customer_id" AND x."code" = 'RI-headlamp'
);
