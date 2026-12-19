-- 372거3960(WO-2612-0179) 엠블럼 5개 '부품' 칸을 기타 부품(조수석 사이드스커트) → 차체로 옮김(대표 2026-12-19 "견적에 부품이 있는데").
-- 옛 규칙이 이름 낱말(엠블럼)로 기타 부품에 넣은 앱에만 칸. 견적 줄은 트렁크 번호 = 관제 차체 파츠가 맡은 요청이라 새 규칙에선 차체 › 부품.
-- 시작·끝·작업자·작업 시간 기록은 그대로. 칸 번호로 찾으므로 다른 DB에서는 아무것도 바꾸지 않는다.
WITH "mv" AS (
  UPDATE "work_step" SET "part" = '차체'
  WHERE "id" = '109677b6-4fcf-465e-ba70-98b4135ec385'::uuid AND "rsc_local" = true AND "rsc_task_id" IS NULL AND "part" = '기타 부품' AND "process" = 'parts'
  RETURNING "work_order_id"
)
INSERT INTO "audit_log" ("actor_id", "action", "entity_type", "entity_id", "before", "after")
SELECT NULL, 'work.cell_part_move', 'work_order', w."doc_no", jsonb_build_object('cell', '기타 부품 부품'), jsonb_build_object('cell', '차체 부품', 'why', '대표 지시: 엠블럼 부품은 트렁크(관제 차체) 요청(2026-12-19)')
FROM "mv" m JOIN "work_order" w ON w."id" = m."work_order_id";
