-- 관제 파츠 '가니쉬'를 우리 표준 이름 '가니시'로(대표 2026-12-17 "관제든 상품화 앱이든 가니쉬/가니시, 휀더/펜더 뭘 써도 우린 표준명으로 이해하고 표준명으로 쓴다").
-- 앱은 이제 관제 파츠 이름을 설정 › 차 부위 '다른 말 → 표준 말' 낱말 표로 바꿔 읽는다. 지난 기록·설정의 파츠 이름도 같게 맞춘다.
UPDATE "work_step" SET "part" = '가니시' WHERE "part" = '가니쉬';
--> statement-breakpoint
UPDATE "work_step" SET "part" = '펜더' WHERE "part" IN ('휀더', '휀다', '훼더');
--> statement-breakpoint
UPDATE "rsc_log" SET "part_name" = '가니시' WHERE "part_name" = '가니쉬';
--> statement-breakpoint
UPDATE "rsc_log" SET "part_name" = '펜더' WHERE "part_name" IN ('휀더', '휀다', '훼더');
--> statement-breakpoint
-- 파츠×작업 설정(부위 → 파츠, 배운 짝, 함께 떼는 파츠)과 테크베이 설정(현황표 파츠 낱말 '가니쉬: …')의 파츠 이름
UPDATE "app_config"
SET "data" = replace(replace(replace("data"::text, '"가니쉬"', '"가니시"'), '"가니쉬|', '"가니시|'), '가니쉬:', '가니시:')::jsonb
WHERE ("key" LIKE 'work.%' OR "key" LIKE 'techbay%') AND "data"::text LIKE '%가니쉬%';
--> statement-breakpoint
-- 공정 이름 '탈착' → '탈거'(대표 2026-12-17 "우리 공정명 탈착을 탈거로 … 앱의 탈착은 모두 탈거로").
-- 관제 작업 이름 '탈착'은 앱이 '탈거'로 읽는다(rscTaskName). 관제에 보낼 때는 작업 번호로 보내 이름과 무관.
UPDATE "rsc_log" SET "task" = '탈거' WHERE "task" = '탈착';
--> statement-breakpoint
UPDATE "app_config"
SET "data" = replace("data"::text, '"탈착"', '"탈거"')::jsonb
WHERE ("key" LIKE 'work.%' OR "key" LIKE 'techbay%') AND "data"::text LIKE '%"탈착"%';
--> statement-breakpoint
-- 저장된 '다른 말 → 표준 말' 낱말 표에 '탈부착 = 탈착'(떼었다 다시 닮)을 더한다(없을 때만)
UPDATE "app_config"
SET "data" = jsonb_set("data", '{words}', COALESCE("data"->'words', '[]'::jsonb) || '[{"from":"탈부착","to":"탈착"}]'::jsonb)
WHERE "key" = 'body.aliases' AND jsonb_typeof("data"->'words') = 'array'
  AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements("data"->'words') w WHERE w->>'from' = '탈부착');
--> statement-breakpoint
-- 사내 표준서 본문·제목
UPDATE "std_section" SET "title" = replace(replace(replace(replace(replace(replace(replace("title", '탈착', '탈거'), '탈거을', '탈거를'), '탈거은', '탈거는'), '탈거과', '탈거와'), '탈거이 ', '탈거가 '), '탈거으로', '탈거로'), '탈거이면', '탈거면'), "body" = replace(replace(replace(replace(replace(replace(replace("body", '탈착', '탈거'), '탈거을', '탈거를'), '탈거은', '탈거는'), '탈거과', '탈거와'), '탈거이 ', '탈거가 '), '탈거으로', '탈거로'), '탈거이면', '탈거면') WHERE "title" LIKE '%탈착%' OR "body" LIKE '%탈착%';
--> statement-breakpoint
-- 공임 표의 떼었다 다시 다는 항목은 탈착(견적 뜻)
UPDATE "std_section" SET "body" = replace("body", '| RR-01 | 탈거(범퍼·도어 트림 등) |', '| RR-01 | 탈착(범퍼·도어 트림 등) |') WHERE "body" LIKE '%RR-01 | 탈거(%';
--> statement-breakpoint
-- 공정 이름 '부착' → '장착'(대표 2026-12-17 "부착도 장착으로 변경한다"). '탈부착'·라벨 부착은 그대로. 관제 작업 이름 '부착'은 앱이 '장착'으로 읽는다.
UPDATE "rsc_log" SET "task" = '장착' WHERE "task" = '부착';
--> statement-breakpoint
UPDATE "app_config"
SET "data" = replace("data"::text, '"부착"', '"장착"')::jsonb
WHERE ("key" LIKE 'work.%' OR "key" LIKE 'techbay%') AND "data"::text LIKE '%"부착"%';
--> statement-breakpoint
UPDATE "std_section" SET "body" = replace(replace(replace("body", '탈거·부착', '탈거·장착'), '→ 6. 부착(', '→ 6. 장착('), '조색/도장·부착', '조색/도장·장착') WHERE "body" LIKE '%부착%';
--> statement-breakpoint
-- 떼었다 다시 다는 일 '탈부착' → '탈착'(대표 2026-12-17 "탈부착도 탈착으로 변경하라"). 위 공정 이름 바꾸기 뒤에 한다.
-- 설정(공임·업체 단가표·견적 자동 규칙·항목 구분 등). 낱말 표는 '탈부착 = 탈착' 줄을 지키려고 뺀다
UPDATE "app_config"
SET "data" = replace("data"::text, '탈부착', '탈착')::jsonb
WHERE "key" <> 'body.aliases' AND "data"::text LIKE '%탈부착%';
--> statement-breakpoint
-- 상담에서 고른 희망 수리 방법
UPDATE "consultation" SET "methods" = replace("methods"::text, '"탈부착"', '"탈착"')::jsonb WHERE "methods"::text LIKE '%"탈부착"%';
--> statement-breakpoint
-- 아직 작성 중(draft)인 견적 줄 이름. 고객·업체에 낸 견적·명세서는 그대로 둔다
UPDATE "estimate_line" l
SET "name" = replace(l."name", '탈부착', '탈착')
FROM "estimate" e
WHERE l."estimate_id" = e."id" AND e."status" = 'draft' AND l."name" LIKE '%탈부착%';
--> statement-breakpoint
-- 사내 표준서 본문·제목
UPDATE "std_section" SET "title" = replace("title", '탈부착', '탈착'), "body" = replace("body", '탈부착', '탈착') WHERE "title" LIKE '%탈부착%' OR "body" LIKE '%탈부착%';
