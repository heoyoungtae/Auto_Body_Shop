-- 최송필·허준수 근무 시작 09:00(대표 2026-12-18 "12월 1일부터", 2026-12-20 "서명과 상관없이 바꾸라고").
-- 서명된 근로계약서(12월 1일부터, 08:30~18:00)의 근무 시작 시각만 09:00으로 바꾼다. 작업시간·근태·급여가 이 값을 읽는다.
WITH "done" AS (
  UPDATE "staff_document" d SET "terms" = jsonb_set(d."terms"::jsonb, '{workStart}', '"09:00"')
  WHERE d."id" IN ('3a9e17e6-c5f8-4aac-9bd8-4f90b85048c9', '2323e758-0a66-459e-b2c4-a0a7480ec9ff')
    AND d."kind" = 'contract' AND d."terms"->>'workStart' = '08:30'
  RETURNING d."id", d."user_id"
)
INSERT INTO "audit_log" ("actor_id", "action", "entity_type", "entity_id", "before", "after")
SELECT NULL, 'staff.contract_hours', 'staff_document', d."id"::text, jsonb_build_object('workStart', '08:30'), jsonb_build_object('workStart', '09:00', 'why', '대표 지시: 12월 1일부터 09:00~18:00, 서명과 상관없이(2026-12-20)')
FROM "done" d;
