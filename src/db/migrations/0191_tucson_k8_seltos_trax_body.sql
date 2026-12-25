-- 투싼 NX4·K8·셀토스·트랙스·트랙스 크로스오버 차형 추가(대표 2026-12-25 "앱에 기록된 차종 … 각각의 차형"): 예전에는 세단·SUV 기본 그림으로 그렸다.
-- 차종 표(설정 › 차종) 현대 투싼 NX4 줄은 tucson_nx4, 기아 K8 줄은 k8, 기아 셀토스 줄은 seltos, 쉐보레 트랙스 1세대 줄은 trax, 크로스오버 줄은 trax_crossover 로 옮긴다.
-- 그 줄에 이은 차의 차형 사본(model_body)도 함께 옮기고, 차형을 직접 고른 차는 예전 기본 차형일 때만 새 차형으로 옮긴다.
-- 찍어 둔 부위 기록(부위·면·칸)은 새 그림에 세단·SUV와 같은 부위가 모두 있어 그대로 읽힌다.
UPDATE "vehicle_model" SET "body_type" = 'tucson_nx4', "updated_at" = now()
  WHERE "body_type" = 'suv' AND "name" = '투싼' AND "gen" = 'NX4'
    AND "maker_id" IN (SELECT "id" FROM "vehicle_maker" WHERE "name" = '현대');
--> statement-breakpoint
UPDATE "vehicle_model" SET "body_type" = 'k8', "updated_at" = now()
  WHERE "body_type" = 'sedan' AND "name" = 'K8'
    AND "maker_id" IN (SELECT "id" FROM "vehicle_maker" WHERE "name" = '기아');
--> statement-breakpoint
UPDATE "vehicle_model" SET "body_type" = 'seltos', "updated_at" = now()
  WHERE "body_type" = 'suv' AND "name" = '셀토스'
    AND "maker_id" IN (SELECT "id" FROM "vehicle_maker" WHERE "name" = '기아');
--> statement-breakpoint
UPDATE "vehicle_model" SET "body_type" = CASE WHEN "gen" = '크로스오버' THEN 'trax_crossover' ELSE 'trax' END, "updated_at" = now()
  WHERE "body_type" = 'suv' AND "name" = '트랙스' AND "gen" IN ('1세대', '크로스오버')
    AND "maker_id" IN (SELECT "id" FROM "vehicle_maker" WHERE "name" = '쉐보레');
--> statement-breakpoint
UPDATE "vehicle" v SET "model_body" = m."body_type"
  FROM "vehicle_model" m
  WHERE v."model_id" = m."id" AND ((m."body_type" = 'k8' AND v."model_body" = 'sedan') OR (m."body_type" IN ('tucson_nx4', 'seltos', 'trax', 'trax_crossover') AND v."model_body" = 'suv'));
--> statement-breakpoint
UPDATE "vehicle" v SET "body_type" = m."body_type"
  FROM "vehicle_model" m
  WHERE v."model_id" = m."id" AND ((m."body_type" = 'k8' AND v."body_type" = 'sedan') OR (m."body_type" IN ('tucson_nx4', 'seltos', 'trax', 'trax_crossover') AND v."body_type" = 'suv'));
