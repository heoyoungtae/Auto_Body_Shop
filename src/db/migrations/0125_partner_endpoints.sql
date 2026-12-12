-- 상품화 앱·관제 주소 바뀜 자동 대처(대표 2026-12-12). 앱이 적는 상태(진단·지문·되돌릴 값)는 바꾼 이력에서 뺀다.
INSERT INTO "setting_track" ("pattern", "mode", "keep", "ignore", "secret", "note") VALUES
	('partner-endpoints-state', 'skip', '{}', '{}', '{}', '주소 진단·화면 프로그램 지문(앱이 적는 상태)')
ON CONFLICT ("pattern") DO NOTHING;
--> statement-breakpoint
-- 매일 점검(일상점검) 06:00(대표 2026-12-12 "06:00 일상점검"). 처음 값 그대로(07:50)였던 곳만 바꾼다
UPDATE "app_config" SET "data" = "data" || '{"at":"06:00"}'::jsonb WHERE "key" = 'techbay-health' AND "data"->>'at' = '07:50';
