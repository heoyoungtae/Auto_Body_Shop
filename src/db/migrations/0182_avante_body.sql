-- 아반떼 차형 추가(대표 2026-12-25 아반떼 AD(2017)·CN7(2021)·CN7 부분변경(2024) 도면): 예전에는 아반떼 CN7도 일반 세단 그림(아반떼 AD 도면)으로 그렸다.
-- AD 도면은 일반 세단 그림과 같은 도면이라 MD·AD 줄은 세단 그대로 둔다. 차종 표(설정 › 차종)의 아반떼 CN7 줄과, 차형을 세단으로 저장해 둔 CN7 차를 새 그림으로 옮긴다.
-- 이름에 CN7 부분변경 낱말(더 뉴 아반떼 CN7·CN7 FL)이 있으면 '세단(아반떼 CN7 부분변경)', 그 밖의 CN7은 '세단(아반떼 CN7)'. 낱말은 body-map DEFAULT_BODY_WORDS.avante_cn7fl·avante_cn7 과 같다.
-- 차종 표 줄이 CN7이어도 차 이름이 부분변경이면 앱이 부분변경 그림으로 그린다(body-map NAME_OVER_MODEL). 찍어 둔 부위 기록은 세단과 같은 부위라 그대로 읽힌다.
UPDATE "vehicle_model" SET "body_type" = 'avante_cn7', "updated_at" = now()
  WHERE "body_type" = 'sedan' AND "name" ~* '아반떼' AND "gen" = 'CN7';
--> statement-breakpoint
UPDATE "vehicle" v SET "model_body" = m."body_type"
  FROM "vehicle_model" m
  WHERE v."model_id" = m."id" AND v."model_body" = 'sedan' AND m."body_type" = 'avante_cn7';
--> statement-breakpoint
UPDATE "vehicle" SET "body_type" = CASE
    WHEN regexp_replace(concat_ws(' ', "model", "src_name"), '\s', '', 'g') ~* 'CN7(FL|부분변경)|더뉴아반떼\(?CN7' THEN 'avante_cn7fl' ELSE 'avante_cn7' END
  WHERE "body_type" = 'sedan' AND regexp_replace(concat_ws(' ', "model", "src_name"), '\s', '', 'g') ~* 'CN7|올뉴아반떼|아반떼N';
