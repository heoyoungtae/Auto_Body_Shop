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
