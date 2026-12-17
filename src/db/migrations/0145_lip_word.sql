-- 저장된 '다른 말 → 표준 말' 낱말 표에 립(lip) 띄어쓰기와 '스트립 = 스트립'(그대로 둠)을 더한다(없을 때만, 대표 2026-12-17 "프론트는 프런트로 추천하고 립이 띄어쓰길").
-- '트립 = 트림'이 프론트립·웨더스트립 안의 '트립'에 걸려 '프런트림'·'웨더스트림'으로 권고하던 것을 막는다.
UPDATE "app_config"
SET "data" = jsonb_set("data", '{words}', "data"->'words' || '[{"from":"프론트립","to":"프런트 립"}]'::jsonb)
WHERE "key" = 'body.aliases' AND jsonb_typeof("data"->'words') = 'array'
  AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements("data"->'words') w WHERE w->>'from' = '프론트립');
--> statement-breakpoint
UPDATE "app_config"
SET "data" = jsonb_set("data", '{words}', "data"->'words' || '[{"from":"프런트립","to":"프런트 립"}]'::jsonb)
WHERE "key" = 'body.aliases' AND jsonb_typeof("data"->'words') = 'array'
  AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements("data"->'words') w WHERE w->>'from' = '프런트립');
--> statement-breakpoint
UPDATE "app_config"
SET "data" = jsonb_set("data", '{words}', "data"->'words' || '[{"from":"스트립","to":"스트립"}]'::jsonb)
WHERE "key" = 'body.aliases' AND jsonb_typeof("data"->'words') = 'array'
  AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements("data"->'words') w WHERE w->>'from' = '스트립');
