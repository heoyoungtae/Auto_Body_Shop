-- 견적에서 더한 번호 정리(대표 2026-12-03 "부위 번호 변경 적용하여 해당 번호가 없어졌는데 차량 이미지에 여전히 남아있다").
-- 견적 줄의 '새 번호로 더하기'·'목록에 없는 부위 넣기'로 생긴 진단 줄인데 이제 어느 견적 줄도 쓰지 않고 사진도 없는 것만 지운다.
-- 진단에서 직접 찍은 번호는 건드리지 않는다. 앞으로는 번호를 바꾸거나 줄을 지울 때 앱이 같은 규칙으로 정리한다(estimate.ts pruneEstimateDamages).
DELETE FROM "ro_damage" d
  WHERE (d."method_reason" LIKE '견적에서 더%' OR d."note" LIKE '견적 %에서 더한%')
    AND NOT EXISTS (SELECT 1 FROM "estimate_line" l WHERE l."damage_id" = d."id")
    AND NOT EXISTS (SELECT 1 FROM "ro_photo" p WHERE p."damage_id" = d."id");
