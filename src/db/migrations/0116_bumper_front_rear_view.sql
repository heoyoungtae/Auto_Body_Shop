-- 범퍼 번호를 앞모습·뒷모습 그림에(대표 2026-12-10 "앞범퍼, 뒷범퍼인데?").
-- 자리를 따로 고른 적 없는 진단 줄(위에서 본 모습 정가운데 = 예전 기본값)만 옮긴다. 손으로 고른 칸은 그대로 둔다.
-- 테크베이 요청 글(메모)에 '조수석'·'운전석' 중 하나만 있으면 그쪽 칸(앞모습: 그림 왼쪽 조수석, 뒷모습: 그림 왼쪽 운전석).
UPDATE "ro_damage" SET "view" = 'front', "cells" = CASE
    WHEN "note" LIKE '%조수석%' AND "note" NOT LIKE '%운전석%' THEN '[3]'::jsonb
    WHEN "note" LIKE '%운전석%' AND "note" NOT LIKE '%조수석%' THEN '[5]'::jsonb
    ELSE '[4]'::jsonb END
WHERE "part" = 'f_bumper' AND "view" = 'top' AND "cells" = '[4]'::jsonb;
--> statement-breakpoint
UPDATE "ro_damage" SET "view" = 'rear', "cells" = CASE
    WHEN "note" LIKE '%운전석%' AND "note" NOT LIKE '%조수석%' THEN '[3]'::jsonb
    WHEN "note" LIKE '%조수석%' AND "note" NOT LIKE '%운전석%' THEN '[5]'::jsonb
    ELSE '[4]'::jsonb END
WHERE "part" = 'r_bumper' AND "view" = 'top' AND "cells" = '[4]'::jsonb;
