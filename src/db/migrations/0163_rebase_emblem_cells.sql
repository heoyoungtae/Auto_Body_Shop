-- 07구0708(WO-2612-0212) 변경 견적 잇기 바로잡기(대표 2026-12-22 "0708부터 이후로 적용").
-- 잇기가 이름만 보고 후드 앰블럼 부품 줄의 탈거·장착을 다른 기타 부품(클래딩) 관제 칸과 차체 칸에 붙여
-- 앰블럼(우리 파츠 기타 부품)에는 부품 칸만 남았다. 공정 칸 규칙(교환 = 탈거·부품·장착)대로 앱에만 탈거·장착 칸을 만든다.
-- 차체 탈거·장착 칸의 줄은 그대로 둔다(규칙도 떼는 줄을 차체 탈거·장착에 잇는다). 다른 칸·기록은 손대지 않는다.
INSERT INTO "work_step" ("work_order_id", "seq", "process", "part", "line_ids", "std_minutes", "workplace_id", "rsc_local")
SELECT wo."id", (SELECT max(x."seq") FROM "work_step" x WHERE x."work_order_id" = wo."id") + p.n, p.process, '기타 부품',
       '["e57cabdb-908f-4a64-b6b1-cb4c23cdb95a"]'::jsonb, 0,
       (SELECT b."workplace_id" FROM "work_step" b WHERE b."work_order_id" = wo."id" AND b."part" = '차체' AND b."process" = 'detach' LIMIT 1), true
FROM "work_order" wo
CROSS JOIN (VALUES (1, 'detach'), (2, 'assemble')) AS p(n, process)
WHERE wo."doc_no" = 'WO-2612-0212'
  AND EXISTS (SELECT 1 FROM "estimate_line" l WHERE l."id" = 'e57cabdb-908f-4a64-b6b1-cb4c23cdb95a' AND l."estimate_id" = wo."estimate_id")
  AND NOT EXISTS (SELECT 1 FROM "work_step" y WHERE y."work_order_id" = wo."id" AND y."part" = '기타 부품' AND y."process" = p.process AND y."line_ids" @> '["e57cabdb-908f-4a64-b6b1-cb4c23cdb95a"]'::jsonb);
