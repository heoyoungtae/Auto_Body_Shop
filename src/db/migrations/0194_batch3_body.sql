-- 쏘렌토 MQ4·모델 3·스포티지 NQ5·쏘나타 DN8·코나 SX2·코나 OS·G80 DH·K5 DL3·K5 JF·아이오닉 5 차형 추가(대표 2026-12-25 "차례대로 차형을 만들자"): 예전에는 공용 SUV·세단 그림으로 그렸다.
-- 차종 표(설정 › 차종)의 그 세대 줄을 새 전용 차형으로 옮기고, 그 줄에 이은 차의 차형 사본(model_body)도 함께 옮긴다.
-- 찍어 둔 부위 기록(부위·면·칸)은 새 그림에 세단·SUV와 같은 부위가 모두 있어 그대로 읽힌다.
UPDATE "vehicle_model" m SET "body_type" = x."body", "updated_at" = now()
  FROM (VALUES ('기아', '쏘렌토', 'MQ4', 'sorento_mq4'), ('테슬라', '모델 3', '1세대', 'model3'), ('기아', '스포티지', 'NQ5', 'sportage_nq5'),
               ('현대', '쏘나타', 'DN8', 'sonata_dn8'), ('현대', '코나', 'SX2', 'kona_sx2'), ('현대', '코나', 'OS', 'kona_os'), ('제네시스', 'G80', 'DH', 'g80_dh'),
               ('기아', 'K5', 'DL3', 'k5_dl3'), ('기아', 'K5', 'JF', 'k5_jf'), ('현대', '아이오닉 5', 'NE', 'ioniq5')) AS x("maker", "name", "gen", "body")
  WHERE m."name" = x."name" AND m."gen" = x."gen" AND m."body_type" IN ('suv', 'sedan', '*suv', '*sedan')
    AND m."maker_id" IN (SELECT "id" FROM "vehicle_maker" WHERE "name" = x."maker");
--> statement-breakpoint
UPDATE "vehicle" v SET "model_body" = m."body_type"
  FROM "vehicle_model" m
  WHERE v."model_id" = m."id" AND m."body_type" IN ('sorento_mq4', 'model3', 'sportage_nq5', 'sonata_dn8', 'kona_sx2', 'kona_os', 'g80_dh', 'k5_dl3', 'k5_jf', 'ioniq5') AND v."model_body" IN ('suv', 'sedan');
--> statement-breakpoint
UPDATE "vehicle" v SET "body_type" = m."body_type"
  FROM "vehicle_model" m
  WHERE v."model_id" = m."id" AND m."body_type" IN ('sorento_mq4', 'model3', 'sportage_nq5', 'sonata_dn8', 'kona_sx2', 'kona_os', 'g80_dh', 'k5_dl3', 'k5_jf', 'ioniq5') AND v."body_type" IN ('suv', 'sedan');
