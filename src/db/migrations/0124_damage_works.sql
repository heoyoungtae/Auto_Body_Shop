-- 수리 방법 → 작업 체크 조합(대표 2026-12-12). 진단 줄마다 할 작업(detach·sheet·replace·paint·spot).
ALTER TABLE "ro_damage" ADD COLUMN IF NOT EXISTS "works" jsonb;
--> statement-breakpoint
-- 지난 기록: 각 수리 건의 지금 견적(취소 안 된 가장 높은 차수) 줄로 작업을 채운다(works.ts workOfLine 과 같은 규칙).
-- 작업이 되는 줄이 하나도 없는 번호는 비워 둔다(예전 수리 방법으로 읽음)
WITH latest AS (
  SELECT DISTINCT ON (repair_order_id) id FROM estimate WHERE status <> 'void' ORDER BY repair_order_id, rev DESC
), lw AS (
  SELECT l.damage_id,
    CASE
      WHEN coalesce(l.labor_code, '') ~ '^(RR|MAT|INR)-' THEN NULL
      WHEN l.labor_code LIKE 'SPOT-%' THEN 'spot'
      WHEN l.labor_code LIKE 'PNT-%' THEN CASE WHEN l.name LIKE '%부분%' THEN 'spot' ELSE 'paint' END
      WHEN l.labor_code LIKE 'SHT-%' THEN 'sheet'
      WHEN l.labor_code LIKE 'RI-%' THEN 'detach'
      WHEN l.category = 'detach' THEN 'detach'
      WHEN l.category IN ('sheet', 'restore') THEN 'sheet'
      WHEN l.category = 'part' THEN 'replace'
      WHEN l.category = 'paint' THEN 'paint'
      WHEN l.category = 'spot' THEN 'spot'
      ELSE NULL END AS w
  FROM estimate_line l JOIN latest e ON e.id = l.estimate_id
  WHERE l.damage_id IS NOT NULL
), agg AS (
  SELECT damage_id, array_agg(DISTINCT w) AS ws FROM lw WHERE w IS NOT NULL GROUP BY damage_id
)
UPDATE "ro_damage" d SET "works" = (
  SELECT jsonb_agg(k ORDER BY o) FROM unnest(ARRAY['detach','sheet','replace','paint','spot']) WITH ORDINALITY AS t(k, o)
  WHERE k = ANY(agg.ws) AND NOT (k = 'spot' AND 'paint' = ANY(agg.ws))
)
FROM agg WHERE agg.damage_id = d.id;
