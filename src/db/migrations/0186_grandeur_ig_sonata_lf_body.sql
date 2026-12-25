-- 그랜저 IG·쏘나타 LF 차형 추가(대표 2026-12-25 "앱에 기록된 차종 … 각각의 차형"): 예전에는 IG는 HG 그림, LF는 세단 기본 그림으로 그렸다.
-- 차종 표(설정 › 차종) 그랜저 줄을 세대마다 나누고(HG → grandeur_hg, IG → grandeur_ig, GN7 은 grandeur 그대로), 쏘나타 LF 줄은 sonata_lf 로 옮긴다.
-- 그 줄에 이은 차의 차형 사본(model_body)도 함께 옮기고, 차형을 직접 고른 차는 예전 그림 차형일 때만 새 차형으로 옮긴다.
-- 찍어 둔 부위 기록(부위·면·칸)은 새 그림에 세단과 같은 부위가 모두 있어 그대로 읽힌다.
UPDATE "vehicle_model" SET "body_type" = CASE "gen" WHEN 'HG' THEN 'grandeur_hg' ELSE 'grandeur_ig' END, "updated_at" = now()
  WHERE "body_type" = 'grandeur' AND "name" = '그랜저' AND "gen" IN ('HG', 'IG')
    AND "maker_id" IN (SELECT "id" FROM "vehicle_maker" WHERE "name" = '현대');
--> statement-breakpoint
UPDATE "vehicle_model" SET "body_type" = 'sonata_lf', "updated_at" = now()
  WHERE "body_type" = 'sedan' AND "name" = '쏘나타' AND "gen" = 'LF'
    AND "maker_id" IN (SELECT "id" FROM "vehicle_maker" WHERE "name" = '현대');
--> statement-breakpoint
UPDATE "vehicle" v SET "model_body" = m."body_type"
  FROM "vehicle_model" m
  WHERE v."model_id" = m."id" AND m."body_type" IN ('grandeur_hg', 'grandeur_ig', 'sonata_lf')
    AND v."model_body" IN ('grandeur', 'sedan');
--> statement-breakpoint
UPDATE "vehicle" v SET "body_type" = m."body_type"
  FROM "vehicle_model" m
  WHERE v."model_id" = m."id" AND (
    (m."body_type" = 'grandeur_ig' AND v."body_type" IN ('grandeur', 'grandeur_hg'))
    OR (m."body_type" = 'sonata_lf' AND v."body_type" = 'sedan'));
