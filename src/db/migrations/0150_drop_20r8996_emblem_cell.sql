-- 20루8996(WO-2612-0166) '기타 부품 › 부품' 칸 지우기(대표 2026-12-19 "기타부품을 지워라. 기록도 지우고").
-- 옛 규칙이 '듀얼 모터 엠블럼' 교환 줄을 기타 부품으로 갈라 만든 앱에만 칸. 새 규칙에선 관제 차체에 든 줄이라 차체 › 부품 한 칸이 맡는다.
-- 칸과 함께 그 칸의 시작·끝·작업 시간 기록(작업시간 분석에 들던 186분)이 지워진다. 사진 없음. 칸 번호로 찾으므로 다른 DB에서는 아무것도 지우지 않는다.
WITH "gone" AS (
  DELETE FROM "work_step"
  WHERE "id" = 'df2ab370-c775-4ac7-9945-caa4c4b4f814'::uuid AND "rsc_local" = true AND "rsc_task_id" IS NULL AND "part" = '기타 부품' AND "process" = 'parts'
  RETURNING "work_order_id", "started_at", "started_by", "ended_at", "ended_by", "actual_minutes"
)
INSERT INTO "audit_log" ("actor_id", "action", "entity_type", "entity_id", "before", "after")
SELECT NULL, 'work.drop_started_extra', 'work_order', w."doc_no",
  jsonb_build_object('cell', '기타 부품 부품', 'startedAt', g."started_at", 'startedBy', g."started_by", 'endedAt', g."ended_at", 'endedBy', g."ended_by", 'actualMinutes', g."actual_minutes"),
  jsonb_build_object('reason', '대표 지시: 옛 규칙이 만든 기타 부품 칸과 기록 지움(2026-12-19)')
FROM "gone" g JOIN "work_order" w ON w."id" = g."work_order_id";
