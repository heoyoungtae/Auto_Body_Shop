-- 88어1294 지금 칸 그대로(대표 2026-12-24 "1294는 작업 중이므로 새 규칙 적용하지 말고. 수정한 규칙대로 나머지는 적용한다").
-- 설정 › 파츠×작업 › 공정 칸 확인 '지금 칸 그대로 둘 차'에 넣는다. 이미 값이 있으면 덧붙인다
UPDATE "app_config"
SET "data" = jsonb_set(
  "data",
  '{cellCheck,keep}',
  (SELECT to_jsonb(array_agg(DISTINCT v)) FROM (
    SELECT jsonb_array_elements_text(COALESCE("data" #> '{cellCheck,keep}', '[]'::jsonb)) AS v
    UNION SELECT '88어1294'
  ) t),
  true
)
WHERE "key" = 'work.parts_task' AND jsonb_typeof("data" -> 'cellCheck') = 'object';
