-- 견적 줄·수리 방법 이름 '탈부착·재조립' → '탈부착'(대표 2026-12-17 "재조립만 해결하라". 법정 '탈부착'이 떼고 다시 달기를 다 담음).
-- 테크베이 글의 '재조립'은 읽는 낱말로 그대로 둔다. 낸 견적·명세서 글은 그대로, 작성 중 견적 줄만.
UPDATE "app_config" SET "data" = replace("data"::text, '탈부착·재조립', '탈부착')::jsonb WHERE "data"::text LIKE '%탈부착·재조립%';
--> statement-breakpoint
UPDATE "estimate_line" l SET "name" = replace(l."name", '탈부착·재조립', '탈부착')
FROM "estimate" e WHERE l."estimate_id" = e."id" AND e."status" = 'draft' AND l."name" LIKE '%탈부착·재조립%';
--> statement-breakpoint
UPDATE "std_section" SET "title" = replace("title", '탈부착·재조립', '탈부착'), "body" = replace("body", '탈부착·재조립', '탈부착') WHERE "title" LIKE '%탈부착·재조립%' OR "body" LIKE '%탈부착·재조립%';
