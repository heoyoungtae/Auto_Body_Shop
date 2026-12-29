-- 더 뉴 아이오닉 5(2025년식부터) 그림 따로(대표 2026-12-29 카드 '2025년식부터'): 차종 표 아이오닉 5 줄은 하나라
-- 그 줄에 이은 차 중 2025년식부터는 더 뉴 그림. 차형 사본(model_body)만 옮긴다(직접 고른 차형은 그대로).
UPDATE "vehicle" SET "model_body" = 'ioniq5_fl' WHERE "model_body" = 'ioniq5' AND "year" IS NOT NULL AND "year" >= 2025;
