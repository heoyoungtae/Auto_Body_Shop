-- 진단 줄 '진단 전' 구분(대표 2026-12-10 "기본값이 마치 진단한 것처럼 보인다").
-- checked_at = 사람이 진단 칸에서 저장한 때. 비면 앱이 테크베이 요청 글·입고 도면·견적으로 채운 줄이다.
ALTER TABLE "ro_damage" ADD COLUMN "checked_at" timestamp with time zone;
--> statement-breakpoint
-- 사람이 직접 넣은 줄(자동으로 만든 표시가 없는 줄)은 진단한 줄로 본다
UPDATE "ro_damage" SET "checked_at" = "updated_at"
WHERE NOT "from_intake"
  AND coalesce("note", '') NOT LIKE '테크베이 요청%'
  AND coalesce("note", '') NOT LIKE '견적 %에서 더한%';
--> statement-breakpoint
-- 자동으로 만든 줄이라도 뒤에 사람이 그 부위 진단 줄을 저장한 기록(감사 기록)이 있으면 진단한 줄로 본다
UPDATE "ro_damage" d SET "checked_at" = a.at
FROM (
  SELECT r.id AS ro_id, l.after->>'part' AS part, max(l.at) AS at
  FROM "audit_log" l JOIN "repair_order" r ON r.doc_no = l.entity_id
  WHERE l.action = 'repair.damage_save' AND l.entity_type = 'repair_order'
  GROUP BY r.id, l.after->>'part'
) a
WHERE d."checked_at" IS NULL AND d."repair_order_id" = a.ro_id AND d."part" = a.part AND a.at > d."created_at" + interval '2 seconds';
