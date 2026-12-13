-- 테크베이 휴일 반납 위치(대표 2026-12-14): 결과보고서에 구역·상세 위치·차량 사진. 우리 앱에만 적는다(상품화 앱에 기능 없음)
ALTER TABLE work_report ADD COLUMN IF NOT EXISTS ret jsonb;
