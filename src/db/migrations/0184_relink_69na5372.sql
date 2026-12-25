-- 69나5372(RO-2612-0248) 번호 잇기 바로잡기(대표 2026-12-25 "제안대로 진행").
-- 요청 글 "운, 조 사이드스커트 … 구멍 + … 부식으로 구멍 손상"을 읽을 때 '운,'이 버려지고 조수석 사이드실이 손상 종류별로 두 번호(①·②)가 됐다.
-- ②(조수석 사이드실, 견적 줄·사진 없음)는 지우고, 견적에서 손으로 더한 ③ 운전석 사이드실을 요1에 이어 ②로 당긴다.
-- 견적 줄·금액·승인·공정 칸은 그대로(③-1·③-2 줄은 ②-1·②-2로 보인다).
DELETE FROM "ro_damage"
  WHERE "id" = '4e48ffeb-e811-4111-b897-61f431330a77' AND "repair_order_id" = '3c635bc6-6293-44fd-9a7f-ea5476307b97' AND "part" = 'r_sill'
    AND NOT EXISTS (SELECT 1 FROM "estimate_line" l WHERE l."damage_id" = '4e48ffeb-e811-4111-b897-61f431330a77')
    AND NOT EXISTS (SELECT 1 FROM "ro_photo" p WHERE p."damage_id" = '4e48ffeb-e811-4111-b897-61f431330a77');
--> statement-breakpoint
UPDATE "ro_damage" SET "req_nos" = '[1]'::jsonb, "seq" = 2,
    "note" = '테크베이 요청 1번: 운, 조 사이드스커트 상단 피스 구멍 + 사이드스커트 프레임 하단 부식으로 구멍 손상 - 판금', "updated_at" = now()
  WHERE "id" = '29ce0750-e6bf-4023-b128-c65663923873' AND "repair_order_id" = '3c635bc6-6293-44fd-9a7f-ea5476307b97' AND "part" = 'l_sill'
    AND NOT EXISTS (SELECT 1 FROM "ro_damage" x WHERE x."repair_order_id" = '3c635bc6-6293-44fd-9a7f-ea5476307b97' AND x."seq" = 2);
