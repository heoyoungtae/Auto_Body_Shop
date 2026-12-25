-- 싼타페 3세대(DM) 차형 추가(대표 2026-12-25 DM 도면): 예전에는 도면이 없어 SUV 기본 그림으로 그렸다.
-- 차종 표(설정 › 차종)의 현대 싼타페 DM 줄을 새 차형으로 옮기고, 그 줄에 이은 차와 차형을 SUV로 저장해 둔 그 세대 차도 함께 옮긴다.
-- 찍어 둔 부위 기록(부위·면·칸)은 새 그림에 SUV 와 같은 부위가 모두 있어 그대로 읽힌다.
UPDATE "vehicle_model" SET "body_type" = 'santafe_dm', "updated_at" = now()
  WHERE "body_type" = 'suv' AND "name" = '싼타페' AND "gen" = 'DM'
    AND "maker_id" IN (SELECT "id" FROM "vehicle_maker" WHERE "name" = '현대');
--> statement-breakpoint
UPDATE "vehicle" v SET "model_body" = m."body_type"
  FROM "vehicle_model" m
  WHERE v."model_id" = m."id" AND v."model_body" = 'suv' AND m."body_type" = 'santafe_dm';
--> statement-breakpoint
UPDATE "vehicle" v SET "body_type" = m."body_type"
  FROM "vehicle_model" m
  WHERE v."model_id" = m."id" AND v."body_type" = 'suv' AND m."body_type" = 'santafe_dm';
