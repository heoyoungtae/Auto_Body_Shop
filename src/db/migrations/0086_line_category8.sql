-- 견적 항목 구분을 8가지로 바꾼다(대표 2026-12-02): 도색·판금·복원·범퍼 오버홀·탈부착·부분도색·부품·기타.
-- 금액·줄 수는 그대로 두고 구분 값만 옮긴다. 규칙은 estimate-rules buildLines 와 같게 해서
-- 작성 중인 견적을 진단과 다시 맞출 때(diagnosisDiff) 줄이 지워지고 다시 생기지 않게 한다.
-- 1) 외주 → 기타(외주 줄은 OUT- 코드·이름의 '외주'로 알아본다)
UPDATE "estimate_line" SET "category" = 'etc' WHERE "category" = 'outsource';--> statement-breakpoint
-- 2) 복원: 휠 판금(휠 복원)·휠 도장·복원 항목(RST-)
UPDATE "estimate_line" SET "category" = 'restore'
  WHERE "category" IN ('sheet', 'paint', 'etc') AND "labor_code" ~ '^(RST-|SHT-wheel|PNT-wheel)';--> statement-breakpoint
-- 3) 부분도색: 판 일부 도장(SPOT·부분 도장 범위 손상의 도장·재료비·내판), 작은 부품 도장(몰딩·가니시·스포일러), 붓펜 터치업
UPDATE "estimate_line" SET "category" = 'spot'
  WHERE "category" = 'paint' AND (
    "labor_code" ~ '^(SPOT|TOUCH|PNT-molding|PNT-spoiler)'
    OR "name" LIKE '%부분 도장%'
    OR ("labor_code" ~ '^(PNT|MAT|INR)-' AND "damage_id" IN (SELECT "id" FROM "ro_damage" WHERE "paint_scope" = 'part'))
  );--> statement-breakpoint
-- 4) 범퍼 오버홀: 판금하고 한판 도장까지 하는 범퍼(수리 방법 '부분 수리', 도장 범위 한판)의 판금·도장·재료비·내판·탈부착 줄
UPDATE "estimate_line" SET "category" = 'bumper'
  WHERE "category" IN ('sheet', 'paint', 'detach')
    AND "labor_code" ~ '^(SHT|PNT|MAT|INR|RI|RR)-bumper'
    AND "damage_id" IN (SELECT "id" FROM "ro_damage" WHERE "part" LIKE '%bumper' AND "method" = 'partial' AND "paint_scope" <> 'part');--> statement-breakpoint
-- 5) 이미 발급한 정비명세서의 내역(snapshot.lines)도 같은 견적 줄의 새 구분으로(금액·이름은 그대로). 거래명세서 항목별 금액이 여기서 나온다
UPDATE "repair_statement" rs SET "snapshot" = jsonb_set(rs."snapshot", '{lines}', (
  SELECT COALESCE(jsonb_agg(
    CASE
      WHEN el."category" IS NOT NULL THEN jsonb_set(t.x, '{category}', to_jsonb(el."category"))
      WHEN t.x->>'category' = 'outsource' THEN jsonb_set(t.x, '{category}', '"etc"'::jsonb)
      ELSE t.x
    END ORDER BY t.o), '[]'::jsonb)
  FROM jsonb_array_elements(rs."snapshot"->'lines') WITH ORDINALITY AS t(x, o)
  LEFT JOIN LATERAL (
    SELECT l."category" FROM "estimate_line" l
    WHERE l."estimate_id" = rs."estimate_id" AND l."name" = t.x->>'name' AND l."approved" = true
    ORDER BY l."seq" LIMIT 1
  ) el ON true
))
WHERE jsonb_typeof(rs."snapshot"->'lines') = 'array';--> statement-breakpoint
-- 6) 공업사가 더한 공임 항목의 '외주' 구분 → 기타(화면에서도 바꿔 읽지만 저장값도 맞춘다)
UPDATE "app_config" SET "data" = (
  SELECT COALESCE(jsonb_agg(CASE WHEN x->>'cat' = 'outsource' THEN jsonb_set(x, '{cat}', '"etc"'::jsonb) ELSE x END), '[]'::jsonb)
  FROM jsonb_array_elements("data") x
) WHERE "key" = 'labor_custom' AND jsonb_typeof("data") = 'array';
