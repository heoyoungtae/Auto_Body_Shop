-- 출고 약속 소급(대표 2026-12-04 "접수 건에 출고 약속이 비어 있는 것은 소급해서 다 채워라"): 상담의 희망 납기(테크베이는 반납일)로 빈 견적·작업 지시서 출고 약속을 채운다. 취소 건은 뺀다
UPDATE "estimate" e SET "due_date" = c."want_date"::text
FROM "repair_order" r, "consultation" c
WHERE e."repair_order_id" = r."id" AND r."consultation_id" = c."id"
  AND e."due_date" IS NULL AND c."want_date" IS NOT NULL AND r."status" <> 'cancelled' AND e."status" <> 'void';--> statement-breakpoint
UPDATE "work_order" w SET "due_date" = COALESCE(e."due_date", c."want_date"::text)
FROM "repair_order" r
JOIN "consultation" c ON c."id" = r."consultation_id"
LEFT JOIN "estimate" e ON e."id" = (SELECT x."id" FROM "estimate" x WHERE x."repair_order_id" = r."id" AND x."due_date" IS NOT NULL ORDER BY x."rev" DESC LIMIT 1)
WHERE w."repair_order_id" = r."id" AND w."due_date" IS NULL AND COALESCE(e."due_date", c."want_date"::text) IS NOT NULL AND r."status" <> 'cancelled';
