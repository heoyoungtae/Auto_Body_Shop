-- 20루8996(WO-2612-0166) 부품 칸 합치기(대표 2026-12-19 "차체에 부품이 아니라 기타부품에 탈거·부품·장착").
-- 트렁크 마크·듀얼 모터 엠블럼 교환은 떼어 낸 기타 부품 파츠의 일. 옛 규칙이 마크는 차체 › 부품, 엠블럼은 기타 부품 › 부품으로 갈라 만들었다.
-- 두 칸은 같은 발주로 같은 때 시작했고 기타 부품 칸이 나중에 끝났으므로(둘 다 받은 때) 그 칸에 마크 줄을 더하고 차체 › 부품 칸을 지운다.
-- 기타 부품 탈거·장착 칸은 새 규칙 다시 맞추기(cellRulesTick)가 앱에만으로 만든다. 칸 번호로 찾으므로 다른 DB에서는 아무것도 바꾸지 않는다.
WITH "keep" AS (
  UPDATE "work_step" SET "line_ids" = "line_ids" || '["a8a3f077-7e67-4b3c-89d7-0cb4ac16bcc1"]'::jsonb
  WHERE "id" = 'df2ab370-c775-4ac7-9945-caa4c4b4f814'::uuid AND "part" = '기타 부품' AND "process" = 'parts'
    AND NOT ("line_ids" @> '["a8a3f077-7e67-4b3c-89d7-0cb4ac16bcc1"]'::jsonb)
    AND EXISTS (SELECT 1 FROM "work_step" WHERE "id" = 'a90d5e69-de9a-4ff1-ba5f-84a2fb08d492'::uuid AND "part" = '차체' AND "process" = 'parts' AND "rsc_local" = true)
  RETURNING "work_order_id"
), "gone" AS (
  DELETE FROM "work_step"
  WHERE "id" = 'a90d5e69-de9a-4ff1-ba5f-84a2fb08d492'::uuid AND "part" = '차체' AND "process" = 'parts' AND "rsc_local" = true AND "rsc_task_id" IS NULL
    AND EXISTS (SELECT 1 FROM "keep")
  RETURNING "work_order_id", "started_at", "ended_at", "actual_minutes"
)
INSERT INTO "audit_log" ("actor_id", "action", "entity_type", "entity_id", "before", "after")
SELECT NULL, 'work.drop_started_extra', 'work_order', w."doc_no",
  jsonb_build_object('cell', '차체 부품(트렁크 마크)', 'startedAt', g."started_at", 'endedAt', g."ended_at", 'actualMinutes', g."actual_minutes"),
  jsonb_build_object('reason', '대표 지시: 교환 부품은 떼어 낸 기타 부품 파츠의 일, 기타 부품 › 부품 칸에 합침(2026-12-19)')
FROM "gone" g JOIN "work_order" w ON w."id" = g."work_order_id";
