-- 51루1411(RO-2612-0235, ES-2612-0345) 클래딩 줄을 요6 진단(③)으로 옮김(대표 2026-12-25 "고칠 안이 맞다", "원인은 고쳐야지").
-- 견적 쓸 때(12-23 16:43~16:45) 클래딩 탈부착·도장·부품 줄이 ②(요4 앞범퍼 부분도색)로 옮겨졌고 ③(요6 분리형 클래딩 교체)은 줄 없이 남았다.
-- 관제는 클래딩 파츠(기타 부품 30117: 탈거·부품·조색/도장·장착)를 요6에 묶었다 → 줄도 요6 진단으로. 금액·승인은 그대로.
UPDATE "estimate_line" SET "damage_id" = '9c4c88e3-6a9a-4875-81b4-75c402d535ee',
    "sub_no" = CASE "id" WHEN '0534b467-594e-49aa-b5de-b8e4e57b8064' THEN 1 WHEN '980a6741-5954-4e43-8cfa-5069c45fd5f9' THEN 2 ELSE 3 END
  WHERE "id" IN ('0534b467-594e-49aa-b5de-b8e4e57b8064', '980a6741-5954-4e43-8cfa-5069c45fd5f9', '42cfb076-f38d-4211-b350-eda216b7c8c1')
    AND "damage_id" = 'c122d7a4-ddc5-419a-b1f2-e6874a57b13e';
--> statement-breakpoint
UPDATE "estimate_line" SET "sub_no" = CASE "id" WHEN '618c5a5c-0d9a-40c5-a6dc-b171363399ef' THEN 1 ELSE 2 END
  WHERE "id" IN ('618c5a5c-0d9a-40c5-a6dc-b171363399ef', 'd31953e3-3375-40cf-9782-5cdc992ffd91')
    AND "damage_id" = 'c122d7a4-ddc5-419a-b1f2-e6874a57b13e';
--> statement-breakpoint
-- 공정 칸 줄: 규칙(요청 줄은 그 요청을 맡은 관제 파츠 칸에)으로 다시 계획한 것과 같게. 칸·작업 기록(시작·끝·작업자)은 그대로, 구분(관제만 등)은 관제 읽을 때 다시 정해진다
UPDATE "work_step" SET "line_ids" = CASE "rsc_task_id"
    WHEN 99280 THEN '["d31953e3-3375-40cf-9782-5cdc992ffd91","f8af5f99-bea1-4949-befb-47fc842f1d59"]'::jsonb
    WHEN 99283 THEN '["d31953e3-3375-40cf-9782-5cdc992ffd91","f8af5f99-bea1-4949-befb-47fc842f1d59"]'::jsonb
    WHEN 99281 THEN '["618c5a5c-0d9a-40c5-a6dc-b171363399ef"]'::jsonb
    WHEN 99282 THEN '["618c5a5c-0d9a-40c5-a6dc-b171363399ef"]'::jsonb
    WHEN 99264 THEN '["0534b467-594e-49aa-b5de-b8e4e57b8064","42cfb076-f38d-4211-b350-eda216b7c8c1"]'::jsonb
    WHEN 99265 THEN '["42cfb076-f38d-4211-b350-eda216b7c8c1"]'::jsonb
    WHEN 99266 THEN '["980a6741-5954-4e43-8cfa-5069c45fd5f9"]'::jsonb
    WHEN 99267 THEN '["0534b467-594e-49aa-b5de-b8e4e57b8064","42cfb076-f38d-4211-b350-eda216b7c8c1"]'::jsonb
  END
  WHERE "work_order_id" = (SELECT "id" FROM "work_order" WHERE "doc_no" = 'WO-2612-0230')
    AND "rsc_task_id" IN (99264, 99265, 99266, 99267, 99280, 99281, 99282, 99283);
