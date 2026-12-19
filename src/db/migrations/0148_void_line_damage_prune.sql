-- 견적에서 더한 번호인데 무효(void)가 된 지난 차수 줄만 가리키는 것 정리(대표 2026-12-19 51보2293 '추1은 지워야지').
-- 변경 견적에서 줄을 다른 번호로 옮기면 지난 차수 줄이 옛 번호를 붙잡아 진행표에 '추N · 견적 작업항목 없음'이 남았다.
-- 지금 쓰는(무효 아닌) 견적 줄이 없고 사진도 없는 것만 지우고, 지난 차수 줄은 '번호 없음'으로 둔다(금액·이름 그대로).
-- 앞으로는 앱이 같은 규칙으로 정리한다(estimate.ts pruneEstimateDamages). 무효 줄이 하나도 없던 번호는 건드리지 않는다.
CREATE TEMP TABLE "_void_only_damage" AS
  SELECT d."id", d."repair_order_id", d."seq" FROM "ro_damage" d
  WHERE (d."method_reason" LIKE '견적에서 더%' OR d."note" LIKE '견적 %에서 더한%')
    AND EXISTS (SELECT 1 FROM "estimate_line" l WHERE l."damage_id" = d."id")
    AND NOT EXISTS (SELECT 1 FROM "estimate_line" l JOIN "estimate" e ON e."id" = l."estimate_id" WHERE l."damage_id" = d."id" AND e."status" <> 'void')
    AND NOT EXISTS (SELECT 1 FROM "ro_photo" p WHERE p."damage_id" = d."id");
--> statement-breakpoint
INSERT INTO "audit_log" ("actor_id", "action", "entity_type", "entity_id", "after")
SELECT NULL, 'estimate.damage_prune', 'repair_order', r."doc_no", jsonb_build_object('removed', jsonb_build_array(concat(x."seq", '번')), 'why', '무효 차수 줄만 가리킴')
FROM "_void_only_damage" x JOIN "repair_order" r ON r."id" = x."repair_order_id";
--> statement-breakpoint
UPDATE "estimate_line" SET "damage_id" = NULL WHERE "damage_id" IN (SELECT "id" FROM "_void_only_damage");
--> statement-breakpoint
DELETE FROM "ro_damage" WHERE "id" IN (SELECT "id" FROM "_void_only_damage");
--> statement-breakpoint
DROP TABLE "_void_only_damage";
