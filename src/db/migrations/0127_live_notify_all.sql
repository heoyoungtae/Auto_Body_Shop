-- 화면 실시간 반영 2단계(대표 2026-12-12 "모든 화면이 이렇게 되어야 하지 않나. 목록이나 입력이나"):
-- 업무 표 전체에 'live' 알림을 붙인다. 알림에는 표 이름과 그 줄의 번호들(id 와 *_id 칸)만 담는다.
-- 앱이 저절로 계속 쓰는 시스템 표(설정 저장소·기록·세션·관제 기록·예약 작업 등)는 뺀다: 화면이 쉬지 않고 새로 읽지 않게.
-- 작업 칸·작업 지시서·결과보고서·수리 건·정비명세서는 0126 트리거가 이미 알린다.
CREATE OR REPLACE FUNCTION live_notify_any() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  j jsonb;
  ids jsonb;
BEGIN
  IF TG_OP = 'DELETE' THEN j := to_jsonb(OLD); ELSE j := to_jsonb(NEW); END IF;
  SELECT coalesce(jsonb_agg(value), '[]'::jsonb) INTO ids FROM jsonb_each(j)
    WHERE (key = 'id' OR key LIKE '%\_id') AND jsonb_typeof(value) = 'string';
  PERFORM pg_notify('live', json_build_object('t', TG_TABLE_NAME, 'ids', ids)::text);
  RETURN NULL;
END $$;
--> statement-breakpoint
DO $$
DECLARE
  t text;
BEGIN
  FOR t IN
    SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'r'
      AND c.relname NOT IN (
        -- 0126 이 이미 알리는 표
        'work_step', 'work_order', 'work_report', 'repair_order', 'repair_statement',
        -- 앱이 저절로 쓰는 시스템 표
        'app_config', 'audit_log', 'edit_presence', 'error_log', 'job_run', 'session', 'rsc_log',
        'carbook_session', 'carbook_otp', 'carbook_push', 'carbook_alert_log', 'staff_push', 'face_try',
        'doc_sequence', 'setting_change', 'setting_mark', 'setting_track', 'report_snapshot', 'work_step_backup',
        'user_branch_pref', 'carbook_pref', 'price_history'
      )
      AND c.relname NOT LIKE '\_\_%'
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON %I', t || '_live', t);
    EXECUTE format('CREATE TRIGGER %I AFTER INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION live_notify_any()', t || '_live', t);
  END LOOP;
END $$;
