-- 싼타페 세대별·팰리세이드 차형 추가(대표 2026-12-25 "싼타페"·"팰리세이드" 도면): 예전에는 모두 SUV 기본 그림(싼타페 TM 처음 모양)으로 그렸다.
-- 차종 표(설정 › 차종)의 현대 싼타페 CM·TM·MX5 줄과 팰리세이드 LX2 줄을 새 차형으로 옮긴다(싼타페 DM·팰리세이드 LX3 은 도면이 없어 SUV 그대로).
-- 그 줄에 이은 차와, 차형을 SUV로 저장해 둔 그 세대 차도 함께 옮긴다. 찍어 둔 부위 기록(부위·면·칸)은 새 그림에 SUV 와 같은 부위가 모두 있어 그대로 읽힌다.
-- 표에 안 이은 차는 이름 낱말(body-map DEFAULT_BODY_WORDS.santafe_*·palisade)로 짐작한다.
UPDATE "vehicle_model" SET "body_type" = CASE
    WHEN "name" = '싼타페' AND "gen" = 'CM' THEN 'santafe_cm'
    WHEN "name" = '싼타페' AND "gen" = 'TM' THEN 'santafe_tm'
    WHEN "name" = '싼타페' AND "gen" = 'MX5' THEN 'santafe_mx5'
    ELSE 'palisade' END, "updated_at" = now()
  WHERE "body_type" = 'suv' AND "maker_id" IN (SELECT "id" FROM "vehicle_maker" WHERE "name" = '현대')
    AND (("name" = '싼타페' AND "gen" IN ('CM', 'TM', 'MX5')) OR ("name" = '팰리세이드' AND "gen" = 'LX2'));
--> statement-breakpoint
UPDATE "vehicle" v SET "model_body" = m."body_type"
  FROM "vehicle_model" m
  WHERE v."model_id" = m."id" AND v."model_body" = 'suv' AND m."body_type" IN ('santafe_cm', 'santafe_tm', 'santafe_mx5', 'palisade');
--> statement-breakpoint
UPDATE "vehicle" v SET "body_type" = m."body_type"
  FROM "vehicle_model" m
  WHERE v."model_id" = m."id" AND v."body_type" = 'suv' AND m."body_type" IN ('santafe_cm', 'santafe_tm', 'santafe_mx5', 'palisade');
