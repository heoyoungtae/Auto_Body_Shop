-- 그랜저 차형 추가(대표 2026-12-25 그랜저 HG(아제라 2012)·GN7(2023) 도면): 예전에는 그랜저도 일반 세단(아반떼 모양) 그림으로 그렸다.
-- 차종 표(설정 › 차종)의 그랜저 줄과 차형을 세단으로 저장해 둔 그랜저 차를 그랜저 그림으로 옮긴다.
-- 이름에 HG·IG·아제라·'더 뉴'가 있으면 '세단(그랜저 HG)', 그 밖의 그랜저는 '세단(그랜저)'(GN7). 낱말은 body-map DEFAULT_BODY_WORDS.grandeur_hg·grandeur 와 같다.
-- 차종 표 줄이 그랜저여도 차 이름이 '그랜저 HG·IG'면 앱이 HG 그림으로 그린다(body-map NAME_OVER_MODEL). 찍어 둔 부위 기록은 세단과 같은 부위라 그대로 읽힌다.
UPDATE "vehicle_model" SET "body_type" = CASE
    WHEN regexp_replace("name", '\s', '', 'g') ~* '아제라|그랜[저져](HG|IG)|(HG|IG)그랜[저져]|HG(240|300|330)|더뉴그랜[저져]' THEN 'grandeur_hg' ELSE 'grandeur' END,
  "updated_at" = now()
  WHERE "body_type" = 'sedan' AND "name" ~* '그랜[저져]|아제라|GN7';
--> statement-breakpoint
UPDATE "vehicle" v SET "model_body" = m."body_type"
  FROM "vehicle_model" m
  WHERE v."model_id" = m."id" AND v."model_body" = 'sedan' AND m."body_type" IN ('grandeur', 'grandeur_hg');
--> statement-breakpoint
UPDATE "vehicle" SET "body_type" = CASE
    WHEN regexp_replace(concat_ws(' ', "model", "src_name"), '\s', '', 'g') ~* '아제라|그랜[저져](HG|IG)|(HG|IG)그랜[저져]|HG(240|300|330)|더뉴그랜[저져]' THEN 'grandeur_hg' ELSE 'grandeur' END
  WHERE "body_type" = 'sedan' AND concat_ws(' ', "model", "src_name") ~* '그랜[저져]|아제라|GN7';
