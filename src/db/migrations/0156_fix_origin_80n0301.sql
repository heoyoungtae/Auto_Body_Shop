-- 80너0301(현대 포터II 2020) 국산·수입 바로잡기(대표 2026-12-21 "국산이잖아").
-- 관제 차 상세 car_type이 '수입'으로 잘못 적혀 있어 관제 채우기가 우리 칸에 imp를 넣었다. 관제 채우기는 빈 칸만 채우므로 다시 덮어쓰지 않는다.
-- 차량번호·차대번호가 모두 맞을 때만 바꾸므로 다른 DB(시험·테스트 서버)에서는 아무것도 바꾸지 않는다.
INSERT INTO "audit_log" ("actor_id", "action", "entity_type", "entity_id", "before", "after")
SELECT NULL, 'vehicle.update', 'vehicle', v."plate_no", jsonb_build_object('origin', v."origin"), jsonb_build_object('origin', 'dom', 'why', '관제 수입 표기 잘못, 대표 확인 국산')
FROM "vehicle" v
WHERE v."plate_no" = '80너0301' AND v."vin" = 'KMFZCY7KBLU767208' AND v."origin" = 'imp';
--> statement-breakpoint
UPDATE "vehicle" SET "origin" = 'dom', "updated_at" = now()
WHERE "plate_no" = '80너0301' AND "vin" = 'KMFZCY7KBLU767208' AND "origin" = 'imp';
