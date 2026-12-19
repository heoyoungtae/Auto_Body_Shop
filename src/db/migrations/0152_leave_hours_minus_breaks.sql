-- 근태 신청·연장 지시의 시간을 휴게를 뺀 인정 시간으로(대표 2026-12-20 "목록과 실제가 달라도 괜찮다는 거냐?").
-- 예전 문서는 끝−시작 그대로(18:00~20:30 = 2.5시간)였다. 지금 휴게(점심 12:00~13:00, 저녁 18:00~18:30, 설정·계약서 값)를 빼서 시간과 제목을 고친다.
WITH "c" AS (
  SELECT a."id", a."title", (a."data"->>'hours')::numeric AS "old",
    split_part(a."data"->>'fromTime', ':', 1)::int * 60 + split_part(a."data"->>'fromTime', ':', 2)::int AS "s",
    split_part(a."data"->>'toTime', ':', 1)::int * 60 + split_part(a."data"->>'toTime', ':', 2)::int AS "e"
  FROM "approval_doc" a
  WHERE a."form_code" = 'F-11-04' AND a."data"->>'leaveKind' IN ('overtime', 'late', 'early', 'out')
    AND a."data"->>'fromTime' ~ '^\d{2}:\d{2}$' AND a."data"->>'toTime' ~ '^\d{2}:\d{2}$'
), "n" AS (
  SELECT c.*, round((c."e" - c."s"
    - greatest(0, least(c."e", 780) - greatest(c."s", 720))
    - greatest(0, least(c."e", 1110) - greatest(c."s", 1080)))::numeric / 60, 2) AS "new"
  FROM "c"
), "done" AS (
  UPDATE "approval_doc" a
  SET "data" = jsonb_set(a."data"::jsonb, '{hours}', to_jsonb(n."new")),
      "title" = replace(a."title", '(' || CASE WHEN n."old"::text LIKE '%.%' THEN rtrim(rtrim(n."old"::text, '0'), '.') ELSE n."old"::text END || '시간)', '(' || CASE WHEN n."new"::text LIKE '%.%' THEN rtrim(rtrim(n."new"::text, '0'), '.') ELSE n."new"::text END || '시간)')
  FROM "n" WHERE a."id" = n."id" AND n."new" > 0 AND n."new" <> n."old"
  RETURNING a."id", n."old", n."new"
)
INSERT INTO "audit_log" ("actor_id", "action", "entity_type", "entity_id", "before", "after")
SELECT NULL, 'leave.hours_minus_breaks', 'approval_doc', d."id"::text, jsonb_build_object('hours', d."old"), jsonb_build_object('hours', d."new", 'why', '휴게 뺀 인정 시간(대표 2026-12-20)')
FROM "done" d;
