-- 레이 차형 추가(대표 2026-12-25 "앱에 기록된 차종 … 각각의 차형"): 예전에는 해치백 기본 그림으로 그렸다.
-- 차종 표(설정 › 차종)의 기아 레이 줄을 새 차형으로 옮기고, 그 줄에 이은 차와 차형을 해치백으로 저장해 둔 그 차도 함께 옮긴다.
-- 찍어 둔 부위 기록(부위·면·칸)은 새 그림에 해치백과 같은 부위가 모두 있어 그대로 읽힌다.
UPDATE "vehicle_model" SET "body_type" = 'ray', "updated_at" = now()
  WHERE "body_type" = 'hatch' AND "name" = '레이'
    AND "maker_id" IN (SELECT "id" FROM "vehicle_maker" WHERE "name" = '기아');
--> statement-breakpoint
UPDATE "vehicle" v SET "model_body" = m."body_type"
  FROM "vehicle_model" m
  WHERE v."model_id" = m."id" AND v."model_body" = 'hatch' AND m."body_type" = 'ray';
--> statement-breakpoint
UPDATE "vehicle" v SET "body_type" = m."body_type"
  FROM "vehicle_model" m
  WHERE v."model_id" = m."id" AND v."body_type" = 'hatch' AND m."body_type" = 'ray';
