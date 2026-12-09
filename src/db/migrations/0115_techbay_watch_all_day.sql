-- 테크베이 상품화 접수 감시 시간 기본값을 하루 내내로(대표 2026-12-09 "기본 확인시간을 24시간으로 하여라").
-- 예전 기본값(08:00~20:00) 그대로 저장된 것만 00:00~23:59 로 바꾼다. 대표가 다른 시각으로 고쳐 둔 값은 그대로 둔다.
UPDATE "app_config" SET "data" = jsonb_set(jsonb_set("data", '{watch,from}', '"00:00"'), '{watch,to}', '"23:59"')
WHERE "key" = 'techbay' AND "data" #>> '{watch,from}' = '08:00' AND "data" #>> '{watch,to}' = '20:00';
