-- 부품 칸 시작 = 견적 승인 때(대표 2026-12-19 "부품은 견적승인으로 시작되고 작업자가 끝을 누른다").
-- 진행 중 지시서에서 아직 시작 안 한 부품 칸(관제만 칸 빼고)을 그 칸 견적 줄이 든 견적의 승인 시각으로 시작한다. 이미 시작·끝난 칸은 그대로.
WITH "c" AS (
  SELECT s."id", w."doc_no", s."part",
    COALESCE(
      (SELECT max(e."approved_at") FROM "estimate_line" l JOIN "estimate" e ON e."id" = l."estimate_id" WHERE l."id"::text IN (SELECT jsonb_array_elements_text(s."line_ids"))),
      we."approved_at"
    ) AS "at"
  FROM "work_step" s
  JOIN "work_order" w ON w."id" = s."work_order_id"
  LEFT JOIN "estimate" we ON we."id" = w."estimate_id"
  WHERE s."process" = 'parts' AND s."started_at" IS NULL AND s."ended_at" IS NULL
    AND (s."stat" IS NULL OR s."stat" <> 'rsc_only') AND w."status" IN ('planned', 'working')
), "done" AS (
  UPDATE "work_step" s SET "started_at" = c."at" FROM "c" WHERE s."id" = c."id" AND c."at" IS NOT NULL
  RETURNING c."doc_no", c."part", c."at"
)
INSERT INTO "audit_log" ("actor_id", "action", "entity_type", "entity_id", "before", "after")
SELECT NULL, 'work.parts_start', 'work_order', d."doc_no", jsonb_build_object('startedAt', NULL), jsonb_build_object('cell', d."part" || ' 부품', 'startedAt', d."at", 'why', '부품 칸은 견적 승인 때 시작(대표 2026-12-19)')
FROM "done" d;
