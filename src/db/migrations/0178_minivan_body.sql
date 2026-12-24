-- 미니밴(카니발) 차형 추가(대표 2026-12-24 "기아 카니발 이 이미지로 차형 만들 수 있나?" → "진행하라"): 예전에는 카니발도 '승합' 그림(스타렉스 모양)으로 그렸다.
-- 차종 표(설정 › 차종)에서 승합으로 둔 미니밴 차종과, 차형을 승합으로 저장해 둔 미니밴 차만 미니밴으로 옮긴다(비워 둔 차는 차종 표·이름으로 저절로 미니밴이 된다).
-- 찍어 둔 부위 기록(부위·면·칸)은 미니밴 그림에 승합과 같은 부위가 모두 있어 그대로 읽힌다(2열 슬라이딩 도어 = 뒷도어). 낱말은 body-map DEFAULT_BODY_WORDS.minivan 과 같다.
UPDATE "vehicle_model" SET "body_type" = 'minivan', "updated_at" = now()
  WHERE "body_type" = 'van' AND "name" ~* '카니발|스타리아|트라제|오딧세이|시에나|알파드|벨파이어';
--> statement-breakpoint
UPDATE "vehicle" SET "model_body" = 'minivan'
  WHERE "model_body" = 'van' AND "model_id" IN (SELECT "id" FROM "vehicle_model" WHERE "body_type" = 'minivan');
--> statement-breakpoint
UPDATE "vehicle" SET "body_type" = 'minivan'
  WHERE "body_type" = 'van' AND concat_ws(' ', "model", "src_name") ~* '카니발|스타리아|트라제|오딧세이|시에나|알파드|벨파이어';
