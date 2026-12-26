-- 모닝 JA·스파크 M300·5시리즈 G30·아반떼 MD·SM6·G70·코란도 C300·GV70·베뉴·GV80 차형 추가(대표 2026-12-26 "진행하라"): 예전에는 공용 해치백·세단·SUV 그림으로 그렸다.
-- 차종 표(설정 › 차종)의 그 세대 줄을 새 전용 차형으로 옮기고, 그 줄에 이은 차의 차형 사본(model_body)도 함께 옮긴다.
-- 찍어 둔 부위 기록(부위·면·칸)은 새 그림에 해치백·세단·SUV와 같은 부위가 모두 있어 그대로 읽힌다.
UPDATE "vehicle_model" m SET "body_type" = x."body", "updated_at" = now()
  FROM (VALUES ('기아', '모닝', 'JA', 'morning_ja'), ('쉐보레', '스파크', 'M300', 'spark_m300'), ('BMW', '5시리즈', 'G30', 'bmw5_g30'),
               ('현대', '아반떼', 'MD', 'avante_md'), ('르노코리아', 'SM6', 'LFD', 'sm6'), ('제네시스', 'G70', 'IK', 'g70'),
               ('KG모빌리티', '코란도', 'C300', 'korando_c300'), ('제네시스', 'GV70', 'JK1', 'gv70'), ('현대', '베뉴', 'QX', 'venue'), ('제네시스', 'GV80', 'JX1', 'gv80')) AS x("maker", "name", "gen", "body")
  WHERE m."name" = x."name" AND m."gen" = x."gen" AND m."body_type" IN ('suv', 'sedan', 'hatch', '*suv', '*sedan', '*hatch')
    AND m."maker_id" IN (SELECT "id" FROM "vehicle_maker" WHERE "name" = x."maker");
--> statement-breakpoint
UPDATE "vehicle" v SET "model_body" = m."body_type"
  FROM "vehicle_model" m
  WHERE v."model_id" = m."id" AND m."body_type" IN ('morning_ja', 'spark_m300', 'bmw5_g30', 'avante_md', 'sm6', 'g70', 'korando_c300', 'gv70', 'venue', 'gv80') AND v."model_body" IN ('suv', 'sedan', 'hatch');
--> statement-breakpoint
UPDATE "vehicle" v SET "body_type" = m."body_type"
  FROM "vehicle_model" m
  WHERE v."model_id" = m."id" AND m."body_type" IN ('morning_ja', 'spark_m300', 'bmw5_g30', 'avante_md', 'sm6', 'g70', 'korando_c300', 'gv70', 'venue', 'gv80') AND v."body_type" IN ('suv', 'sedan', 'hatch');
