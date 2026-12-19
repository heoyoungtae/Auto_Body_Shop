-- 요청 ↔ 견적 줄 잇기 바로잡기(대표 2026-12-19 '바로잡기', 지난 차 다시 판정 전 잇기 오류 2대). 금액·이름·승인은 그대로, 줄의 부위 번호만 옮긴다(앱의 '이 번호로 옮기기'와 같음).
-- 157다6745 ES-2612-0233: '하단 가니쉬' 탈부착·부품·도장 3줄 1번(요1 스키드플레이트) → 2번(요3 가니쉬)
-- 202로4368 ES-2612-0261: '앞범퍼 부분 도장' 1번 → 2번(요2 운전석 앞범퍼 부분도색), '운전석 하단 스키드 몰딩' 1번 → 3번(요3 가니쉬, 대표 답 '몰딩 교환')
-- 줄 번호·옛 부위 번호로 찾으므로 다른 DB(시험·테스트 서버)에서는 아무것도 바꾸지 않는다. 보낸 견적이라 작업항목 번호는 그 부위의 가장 큰 번호 다음.
WITH "mv"("line_id", "from_id", "to_id", "sub_no") AS (
  VALUES
    ('1715a52a-740a-44ce-ac9b-10e864740686'::uuid, '76be43ba-aa47-4e7a-8368-ae6aed1cd1eb'::uuid, '3acc0b06-9f0d-46e9-b8fe-c34a988662f3'::uuid, 2),
    ('f1a0f766-fa69-4b99-96a9-411dbf7e2448'::uuid, '76be43ba-aa47-4e7a-8368-ae6aed1cd1eb'::uuid, '3acc0b06-9f0d-46e9-b8fe-c34a988662f3'::uuid, 3),
    ('4d379445-5109-4ba0-ba6a-27a9c475dfdf'::uuid, '76be43ba-aa47-4e7a-8368-ae6aed1cd1eb'::uuid, '3acc0b06-9f0d-46e9-b8fe-c34a988662f3'::uuid, 4),
    ('51f4e646-ecd7-47fa-ac7b-00ba91c63906'::uuid, '9c064798-1426-4650-b83f-57abfcc0e38b'::uuid, 'f414e8be-d67c-48e6-92e0-7463888414ca'::uuid, 1),
    ('cf75ee46-1458-4633-9d54-dd05b284161b'::uuid, '9c064798-1426-4650-b83f-57abfcc0e38b'::uuid, '07fa0742-a7d8-4540-9561-9aaef49f1cee'::uuid, 1)
), "done" AS (
  UPDATE "estimate_line" l SET "damage_id" = m."to_id", "sub_no" = m."sub_no"
  FROM "mv" m
  WHERE l."id" = m."line_id" AND l."damage_id" = m."from_id"
  RETURNING l."estimate_id", l."name", m."from_id", m."to_id"
)
INSERT INTO "audit_log" ("actor_id", "action", "entity_type", "entity_id", "before", "after")
SELECT NULL, 'estimate.line_move', 'estimate', e."doc_no", jsonb_build_object('name', d."name", 'no', f."seq"), jsonb_build_object('name', d."name", 'no', t."seq", 'why', '요청 잇기 바로잡기(대표 2026-12-19)')
FROM "done" d
JOIN "estimate" e ON e."id" = d."estimate_id"
JOIN "ro_damage" f ON f."id" = d."from_id"
JOIN "ro_damage" t ON t."id" = d."to_id";
--> statement-breakpoint
-- 줄 차례(seq)를 부위 번호순으로 다시(같은 번호 안은 지금 차례 그대로)
UPDATE "estimate_line" l SET "seq" = o."rn"
FROM (
  SELECT x."id", row_number() OVER (PARTITION BY x."estimate_id" ORDER BY d."seq" NULLS LAST, x."seq") AS "rn"
  FROM "estimate_line" x LEFT JOIN "ro_damage" d ON d."id" = x."damage_id"
  WHERE x."estimate_id" IN ('887be600-b3ea-4ed5-a4ac-d366e0d3cecc', 'a2916e58-76a0-46a9-a07a-8be0685ea9f7')
) o
WHERE l."id" = o."id" AND l."seq" <> o."rn";
--> statement-breakpoint
-- 진단 번호의 작업 체크(works)를 줄에 맞춰 다시: 다음 1분 보고 때 worksResyncTick 이 모든 수리 건의 지금 견적으로 한 번 맞춘다
DELETE FROM "app_config" WHERE "key" = 'repair.works_sync_sig';
