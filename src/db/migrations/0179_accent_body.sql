-- 엑센트 차형 추가(대표 2026-12-24 현대 엑센트 5도어 해치백·4도어 세단 도면): 예전에는 엑센트도 일반 세단(아반떼 모양)·해치백(i30 모양) 그림으로 그렸다.
-- 차종 표(설정 › 차종)의 엑센트 줄은 '세단(엑센트)'로, 차형을 세단·해치백으로 저장해 둔 엑센트 차는 엑센트 그림으로 옮긴다.
-- 차종 표 줄이 세단이어도 차 이름이 '엑센트 위트·5도어·해치백'이면 앱이 해치백(엑센트)으로 그린다(body-map NAME_OVER_MODEL).
-- 찍어 둔 부위 기록(부위·면·칸)은 엑센트 그림에 세단·해치백과 같은 부위가 모두 있어 그대로 읽힌다. 낱말은 body-map DEFAULT_BODY_WORDS.accent·accent_sedan 과 같다.
UPDATE "vehicle_model" SET "body_type" = 'accent_sedan', "updated_at" = now()
  WHERE "body_type" = 'sedan' AND "name" ~* '엑센트|액센트|베르나|솔라리스';
--> statement-breakpoint
UPDATE "vehicle" SET "model_body" = 'accent_sedan'
  WHERE "model_body" = 'sedan' AND "model_id" IN (SELECT "id" FROM "vehicle_model" WHERE "body_type" = 'accent_sedan');
--> statement-breakpoint
UPDATE "vehicle" SET "body_type" = 'accent'
  WHERE "body_type" IN ('sedan', 'hatch') AND regexp_replace(concat_ws(' ', "model", "src_name"), '\s', '', 'g') ~* '(엑센트|액센트)(위트|5도어|해치|HB)';
--> statement-breakpoint
UPDATE "vehicle" SET "body_type" = 'accent_sedan'
  WHERE "body_type" = 'sedan' AND concat_ws(' ', "model", "src_name") ~* '엑센트|액센트|베르나|솔라리스';
