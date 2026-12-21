-- 사무실 대기 서버 끊김·고장 알아채기(대표 2026-12-22): 대기 서버가 5초마다 앱에 '저장되는지'를 묻는다(/api/health?w=1).
-- 한 줄만 고쳐 쓴다(쌓이지 않음). 이 표는 앱 화면에서 쓰지 않는다.
CREATE TABLE IF NOT EXISTS "health_beat" (
  "id" integer PRIMARY KEY,
  "at" timestamptz NOT NULL DEFAULT now()
);
