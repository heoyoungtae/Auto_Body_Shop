-- 공용 그림(대표 2026-12-25 "추천대로"): 차종 표 차형 칸의 세단·SUV·해치백·승합·화물은 전용 그림이 없어 차급 기본 그림을 쓰던 줄이다.
-- 이 줄들을 '공용(차급)'('*sedan' 등)으로 옮겨, 설정 › 차종 '공용 그림'에서 고른 그림을 쓰게 한다.
-- 기본 그림을 실제로 그린 차는 전용으로 남긴다: 현대 아반떼 AD(세단 그림), 기아 봉고 III(화물 그림).
-- 공용 그림 처음 값이 예전 그림과 같아 차량 차형 사본(model_body)과 화면 그림은 바뀌지 않는다.
UPDATE "vehicle_model" SET "body_type" = '*' || "body_type", "updated_at" = now()
  WHERE "body_type" IN ('sedan', 'suv', 'hatch', 'van', 'truck')
    AND NOT ("body_type" = 'sedan' AND "name" = '아반떼' AND "gen" = 'AD')
    AND NOT ("body_type" = 'truck' AND "name" = '봉고' AND "gen" = 'PU');
