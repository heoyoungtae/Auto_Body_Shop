-- 테크베이 외장 색 → 차량 색상 코드 소급(대표 2026-12-04 "이전 기록들도 소급 적용하라").
-- 이미 불러온 테크베이 주문의 외장 글(예: '판테라 그레이(PG9)')에서 괄호 안 코드(영문·숫자 2~6자, 영문 1자 이상)를 읽어
-- 색상 코드가 비어 있는 차량에만 넣는다. 이미 적힌 코드는 바꾸지 않는다. 한 차에 주문이 여럿이면 가장 최근 주문.
-- 앞으로는 주문을 불러올 때 앱이 같은 규칙으로 넣는다(partner/service fillColor, techbay-needs colorCodeOf, 정책값 intake.techbay_color).
UPDATE "vehicle" v
  SET "color_code" = s.code, "updated_at" = now()
  FROM (
    SELECT DISTINCT ON (c."vehicle_id") c."vehicle_id",
      upper(coalesce(
        substring(po."payload"->>'color' from '[(（]\s*([A-Za-z0-9]{2,6})\s*[)）]'),
        substring(btrim(po."payload"->>'color') from '^([A-Za-z0-9]{2,6})$')
      )) AS code
    FROM "portal_order" po
    JOIN "consultation" c ON c."id" = po."consultation_id"
    WHERE po."platform" = 'techbay' AND c."vehicle_id" IS NOT NULL AND coalesce(po."payload"->>'color', '') <> ''
    ORDER BY c."vehicle_id", po."created_at" DESC
  ) s
  WHERE v."id" = s."vehicle_id"
    AND coalesce(btrim(v."color_code"), '') = ''
    AND s.code ~ '[A-Z]';
