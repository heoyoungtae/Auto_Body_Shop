-- 30너3763(WO-2612-0167) 가니시 샌딩·조색/도장 관제만 칸 한 번 채우기(대표 2026-12-18 "빈 두 공정칸을 규칙대로 채워라, 관제로 보내지 않는다").
-- 규칙: 관제만 칸 건너뛰고 다음 칸 시작 → 관제만 칸 = 다음 칸(가니시 장착)을 시작한 작업자·시작 시각(시작=끝)·장소, 작업 시간 0.
-- 장착 칸 번호로 찾으므로 다른 DB(시험·테스트 서버)에서는 아무것도 바꾸지 않는다. 작업 지시서 닫기는 관제 따라가기가 다음 읽기 때 한다.
UPDATE "work_step" s SET
  "assignee" = a."started_by",
  "started_at" = a."started_at",
  "started_by" = a."started_by",
  "ended_at" = a."started_at",
  "ended_by" = a."started_by",
  "actual_minutes" = 0,
  "workplace_id" = a."workplace_id",
  "note" = concat_ws(' / ', NULLIF(s."note", ''), '관제만 칸 · 장착 시작 때 함께 채움(관제로 안 보냄)')
FROM "work_step" a
WHERE a."id" = 'fc479927-d2e8-46f4-8b92-beb63d466592'
  AND a."started_at" IS NOT NULL
  AND s."work_order_id" = a."work_order_id"
  AND s."part" = a."part"
  AND s."process" IN ('putty', 'paint')
  AND s."stat" = 'rsc_only'
  AND s."ended_at" IS NULL;
--> statement-breakpoint
INSERT INTO "audit_log" ("actor_id", "action", "entity_type", "entity_id", "after")
SELECT NULL, 'work.rsc_only_fill', 'work_order', w."doc_no", jsonb_build_object('cells', jsonb_build_array('가니시 샌딩', '가니시 조색/도장'), 'from', '가니시 장착', 'rsc', false)
FROM "work_step" a JOIN "work_order" w ON w."id" = a."work_order_id"
WHERE a."id" = 'fc479927-d2e8-46f4-8b92-beb63d466592';
