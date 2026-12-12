-- 화면 실시간 반영(대표 2026-12-12 "30초면 너무 긴 시간", "깜빡이면 안 되고 스크롤 위치도 그대로"):
-- 작업 칸·작업 지시서·결과보고서·수리 건 상태·입고·출고가 바뀌면 DB가 'live' 로 알린다(바뀐 수리 건 번호만).
-- 앱 서버가 듣고 열린 화면에 바로 밀어 준다(src/modules/platform/live.ts). 누가 어디서 바꿨든(관제 읽기 포함) 빠짐없이.
CREATE OR REPLACE FUNCTION live_notify() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  r record;
  ro uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN r := OLD; ELSE r := NEW; END IF;
  IF TG_TABLE_NAME = 'work_step' THEN
    SELECT repair_order_id INTO ro FROM work_order WHERE id = r.work_order_id;
  ELSIF TG_TABLE_NAME = 'repair_order' THEN
    ro := r.id;
  ELSE
    ro := r.repair_order_id;
  END IF;
  PERFORM pg_notify('live', json_build_object('t', TG_TABLE_NAME, 'ro', ro)::text);
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE TRIGGER work_step_live AFTER INSERT OR UPDATE OR DELETE ON "work_step" FOR EACH ROW EXECUTE FUNCTION live_notify();
--> statement-breakpoint
CREATE TRIGGER work_order_live AFTER INSERT OR DELETE OR UPDATE OF "status", "due_date", "mode" ON "work_order" FOR EACH ROW EXECUTE FUNCTION live_notify();
--> statement-breakpoint
CREATE TRIGGER work_report_live AFTER INSERT OR UPDATE ON "work_report" FOR EACH ROW EXECUTE FUNCTION live_notify();
--> statement-breakpoint
CREATE TRIGGER repair_order_live AFTER INSERT OR UPDATE OF "status", "in_at", "parts_out" ON "repair_order" FOR EACH ROW EXECUTE FUNCTION live_notify();
--> statement-breakpoint
CREATE TRIGGER repair_statement_live AFTER INSERT OR UPDATE OF "delivered_at" ON "repair_statement" FOR EACH ROW EXECUTE FUNCTION live_notify();
