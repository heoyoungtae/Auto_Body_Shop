-- 사진 번호판 판독·사진 정보(대표 2026-12-13 "다른 차 사진이 섞인 것을 찾아라", "누가·언제·어떻게 찍었는지 기록").
-- photo_meta 는 앱이 저절로 계속 쓰는 기록 표(찍은 시각 채우기·번호판 읽기)라 화면 실시간 알림을 떼어 낸다(0127 이 붙였던 것).
DROP TRIGGER IF EXISTS photo_meta_live ON photo_meta;
--> statement-breakpoint
ALTER TABLE photo_meta
  ADD COLUMN IF NOT EXISTS ro_id uuid,
  ADD COLUMN IF NOT EXISTS up_by text,
  ADD COLUMN IF NOT EXISTS how text,
  ADD COLUMN IF NOT EXISTS device text,
  ADD COLUMN IF NOT EXISTS dhash text,
  ADD COLUMN IF NOT EXISTS plate text,
  ADD COLUMN IF NOT EXISTS plate_raw text,
  ADD COLUMN IF NOT EXISTS plate_det real,
  ADD COLUMN IF NOT EXISTS plate_ocr real,
  ADD COLUMN IF NOT EXISTS plate_w real,
  ADD COLUMN IF NOT EXISTS read_at timestamp with time zone,
  ADD COLUMN IF NOT EXISTS read_ms integer,
  ADD COLUMN IF NOT EXISTS read_err text,
  ADD COLUMN IF NOT EXISTS suspect_ro uuid,
  ADD COLUMN IF NOT EXISTS suspect_why text,
  ADD COLUMN IF NOT EXISTS suspect_at timestamp with time zone,
  ADD COLUMN IF NOT EXISTS ok_by uuid,
  ADD COLUMN IF NOT EXISTS ok_at timestamp with time zone,
  ADD COLUMN IF NOT EXISTS told_at timestamp with time zone;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS photo_meta_ro_idx ON photo_meta (ro_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS photo_meta_suspect_idx ON photo_meta (suspect_ro);
