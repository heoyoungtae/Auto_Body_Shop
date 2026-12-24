-- 개발자 메일(개발자 2026-12-24): 개발자 창구 설정(dev_access)의 바꾼 이력. 열쇠 목록(사용 횟수가 늘 바뀜, 발급·회수는 감사 기록에 남음)과 메일 보낸 결과는 빼고, 메일 앱 비밀번호는 비밀로.
INSERT INTO "setting_track" ("pattern", "mode", "keep", "ignore", "secret", "note") VALUES
	('dev_access', 'track', '{}', '{keys,mail.lastAt,mail.lastOk,mail.lastErr,mail.at,mail.by}', '{mail.passEnc}', '개발자 창구: 열쇠 목록·메일 결과는 빼고 메일 비밀번호는 비밀')
ON CONFLICT ("pattern") DO NOTHING;
