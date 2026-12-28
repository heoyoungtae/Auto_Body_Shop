-- 쏘나타 DN8 전기형(2019~2022) 그림 따로(대표 2026-12-28 카드 '연식으로 자동(2022까지 전기형)'): 차종 표 DN8 줄은 하나라
-- 그 줄에 이은 차 중 2022년식까지는 전기형 그림, 2023년식부터는 디 엣지 그림. 차형 사본(model_body)만 옮긴다(직접 고른 차형은 그대로).
UPDATE "vehicle" SET "model_body" = 'sonata_dn8_early' WHERE "model_body" = 'sonata_dn8' AND "year" IS NOT NULL AND "year" <= 2022;
