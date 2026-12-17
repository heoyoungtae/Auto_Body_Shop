-- 떼었다 다시 다는 일은 법정 이름 '탈부착'(자동차관리법 시행규칙 별표 26의2, 대표 2026-12-17 "앱도 탈부착으로"). 0140이 '탈착'으로 바꾼 것을 되돌린다.
-- 공정 이름 탈거(떼기)·장착(달기)은 그대로.
UPDATE "app_config"
SET "data" = replace("data"::text, '탈착', '탈부착')::jsonb
WHERE "key" <> 'body.aliases' AND "data"::text LIKE '%탈착%';
--> statement-breakpoint
-- 낱말 표: '탈부착 = 탈착' 줄을 '탈착 = 탈부착'으로 뒤집는다
UPDATE "app_config"
SET "data" = jsonb_set("data", '{words}', (
  SELECT COALESCE(jsonb_agg(CASE WHEN w->>'from' = '탈부착' AND w->>'to' = '탈착' THEN '{"from":"탈착","to":"탈부착"}'::jsonb ELSE w END), '[]'::jsonb)
  FROM jsonb_array_elements("data"->'words') w))
WHERE "key" = 'body.aliases' AND jsonb_typeof("data"->'words') = 'array';
--> statement-breakpoint
-- 낱말 표에 '프론트 = 프런트'(규범 표기)를 더한다(없을 때만)
UPDATE "app_config"
SET "data" = jsonb_set("data", '{words}', "data"->'words' || '[{"from":"프론트","to":"프런트"}]'::jsonb)
WHERE "key" = 'body.aliases' AND jsonb_typeof("data"->'words') = 'array'
  AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements("data"->'words') w WHERE w->>'from' = '프론트');
--> statement-breakpoint
UPDATE "consultation" SET "methods" = replace("methods"::text, '"탈착"', '"탈부착"')::jsonb WHERE "methods"::text LIKE '%"탈착"%';
--> statement-breakpoint
-- 작성 중(draft) 견적 줄 이름만. 낸 견적·명세서는 그대로
UPDATE "estimate_line" l
SET "name" = replace(replace(l."name", '탈착', '탈부착'), '프론트', '프런트')
FROM "estimate" e
WHERE l."estimate_id" = e."id" AND e."status" = 'draft' AND (l."name" LIKE '%탈착%' OR l."name" LIKE '%프론트%');
--> statement-breakpoint
UPDATE "std_section" SET "title" = replace(replace("title", '탈착', '탈부착'), '프론트', '프런트'), "body" = replace(replace("body", '탈착', '탈부착'), '프론트', '프런트') WHERE "title" LIKE '%탈착%' OR "body" LIKE '%탈착%' OR "title" LIKE '%프론트%' OR "body" LIKE '%프론트%';
