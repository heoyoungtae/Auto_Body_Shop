-- 입고 점검 처음 값(대표 2026-12-01): 아직 점검 중인 수리 건도 체크할 것이 남지 않게 채운다(직원이 이미 적은 값은 그대로)
UPDATE "repair_order" SET "valuables_none" = true WHERE "status" = 'intake' AND "valuables_none" = false AND coalesce(trim("valuables"), '') = '';--> statement-breakpoint
UPDATE "repair_order" SET "covers_on" = true, "agree_checked" = true, "agree_move" = true WHERE "status" = 'intake';--> statement-breakpoint
UPDATE "repair_order" SET "key_count" = 1 WHERE "status" = 'intake' AND "key_count" IS NULL;
