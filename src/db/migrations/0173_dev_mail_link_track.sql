-- 개발자 메일 설정 링크(개발자 2026-12-24): 링크 열쇠 해시·기한도 바꾼 이력에서 뺀다(0172 에 더함).
UPDATE "setting_track" SET "ignore" = '{keys,mail.lastAt,mail.lastOk,mail.lastErr,mail.at,mail.by,mail.link}' WHERE "pattern" = 'dev_access';
