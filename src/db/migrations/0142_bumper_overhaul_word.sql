-- 손으로 적은 견적 줄 낱말: '오버홀'만 있으면 부위와 상관없이 범퍼 오버홀로 보던 것을 '범퍼오버홀'(범퍼와 함께일 때만)로(대표 2026-12-17 "제안대로")
UPDATE "app_config"
SET "data" = jsonb_set("data", '{catWords,bumper}', (
  SELECT COALESCE(jsonb_agg(CASE WHEN w #>> '{}' = '오버홀' THEN '"범퍼오버홀"'::jsonb ELSE w END), '[]'::jsonb)
  FROM jsonb_array_elements("data"->'catWords'->'bumper') w))
WHERE "key" = 'estimate.basis' AND jsonb_typeof("data"->'catWords'->'bumper') = 'array';
--> statement-breakpoint
-- 다른 말 → 표준 말 낱말 표에 상품화 앱·테크베이 이름을 더한다(없을 때만, 대표 2026-12-17 "빠지는 일이 없도록")
UPDATE "app_config"
SET "data" = jsonb_set("data", '{words}', "data"->'words' || COALESCE((
  SELECT jsonb_agg(n) FROM jsonb_array_elements('[{"from":"본넷","to":"후드"},{"from":"보넷","to":"후드"},{"from":"본네트","to":"후드"},{"from":"루프패널","to":"지붕"},{"from":"사이드실패널","to":"사이드실"},{"from":"백도어","to":"테일게이트"}]'::jsonb) n
  WHERE NOT EXISTS (SELECT 1 FROM jsonb_array_elements("data"->'words') w WHERE w->>'from' = n->>'from')), '[]'::jsonb))
WHERE "key" = 'body.aliases' AND jsonb_typeof("data"->'words') = 'array';
--> statement-breakpoint
-- 휠하우스는 붙여 쓴다(법정 별표 21의6 '휠하우스'). 세부 부위 이름·설정·작성 중 견적 줄
UPDATE "app_config" SET "data" = replace("data"::text, '휠 하우스', '휠하우스')::jsonb WHERE "data"::text LIKE '%휠 하우스%';
--> statement-breakpoint
UPDATE "ro_damage" SET "sub_part" = replace("sub_part", '휠 하우스', '휠하우스') WHERE "sub_part" LIKE '%휠 하우스%';
--> statement-breakpoint
UPDATE "estimate_line" l SET "name" = replace(l."name", '휠 하우스', '휠하우스')
FROM "estimate" e WHERE l."estimate_id" = e."id" AND e."status" = 'draft' AND l."name" LIKE '%휠 하우스%';
--> statement-breakpoint
-- 양식 목록 이름을 법정 서식 이름으로(별지 제89호의3·제89호의2, 인쇄 제목과 같게)
UPDATE "doc_register" SET "name" = replace(replace("name", '점검·정비 견적서', '자동차점검ㆍ정비견적서'), '점검·정비 명세서', '자동차점검ㆍ정비명세서') WHERE "name" LIKE '%점검·정비 견적서%' OR "name" LIKE '%점검·정비 명세서%';
--> statement-breakpoint
UPDATE "std_section" SET "title" = replace(replace("title", '점검·정비 견적서', '자동차점검ㆍ정비견적서'), '점검·정비 명세서', '자동차점검ㆍ정비명세서'), "body" = replace(replace("body", '점검·정비 견적서', '자동차점검ㆍ정비견적서'), '점검·정비 명세서', '자동차점검ㆍ정비명세서') WHERE "title" LIKE '%점검·정비 견적서%' OR "body" LIKE '%점검·정비 견적서%' OR "title" LIKE '%점검·정비 명세서%' OR "body" LIKE '%점검·정비 명세서%';
--> statement-breakpoint
-- 휠하우스·사이드실은 붙여 쓴다(표준서 본문)
UPDATE "std_section" SET "title" = replace(replace("title", '휠 하우스', '휠하우스'), '사이드 실', '사이드실'), "body" = replace(replace("body", '휠 하우스', '휠하우스'), '사이드 실', '사이드실') WHERE "title" LIKE '%휠 하우스%' OR "body" LIKE '%휠 하우스%' OR "title" LIKE '%사이드 실%' OR "body" LIKE '%사이드 실%';
