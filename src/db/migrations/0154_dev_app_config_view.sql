-- 개발자 창구(대표 2026-12-20 "모두 진행"): 회사 설정(app_config)은 비밀값이 섞일 수 있어 통째로 막았더니, 설정값 확인 조회가 막혀 오류 목록에 쌓였다.
-- 비밀값을 지운 읽기용 보기(dev_app_config)를 만든다. 창구 역할은 이 보기만 읽고 app_config 원본은 계속 못 읽는다.
-- dev_scrub: JSON 안 이름이 비밀번호·토큰·비밀·암호화(…Enc)·해시(…Hash)·PIN 같은 칸은 통째로 뺀다(깊이 상관없이)
CREATE OR REPLACE FUNCTION dev_scrub(j jsonb) RETURNS jsonb LANGUAGE plpgsql IMMUTABLE AS $$
BEGIN
  IF j IS NULL THEN RETURN NULL; END IF;
  IF jsonb_typeof(j) = 'object' THEN
    RETURN coalesce((
      SELECT jsonb_object_agg(e.k, dev_scrub(e.v)) FROM jsonb_each(j) AS e(k, v)
      WHERE e.k !~* '(password|passwd|passcode|secret|token|cookie|credential|private|vapid|apikey|api_key|servicekey|service_key|authkey|auth_key)'
        AND e.k !~* '(^pwd?$|^otp|_otp|otp$|enc$|hash$|pin$)' AND e.k !~ 'Otp'
    ), '{}'::jsonb);
  ELSIF jsonb_typeof(j) = 'array' THEN
    RETURN coalesce((SELECT jsonb_agg(dev_scrub(a.v) ORDER BY a.i) FROM jsonb_array_elements(j) WITH ORDINALITY AS a(v, i)), '[]'::jsonb);
  END IF;
  RETURN j;
END $$;
--> statement-breakpoint
-- 열쇠·암호 저장소 자체인 설정(개발자 열쇠·푸시 비밀키·도난 대비·도메인 계정 금고)은 줄째 뺀다
CREATE OR REPLACE VIEW dev_app_config AS
  SELECT c.key, dev_scrub(c.data) AS data, c.updated_at
  FROM app_config c
  WHERE c.key NOT IN ('dev_access', 'carbook_vapid', 'server_vault', 'domain');
--> statement-breakpoint
-- 12-19~12-20 개발자 창구 조회 실패가 DB 오류로 오류 목록에 쌓인 것(39번)을 지운다. 창구 감사 기록에 실패로 남은 조회와 10초 안에 난 DB 오류만
DELETE FROM error_log e
WHERE e.kind = 'db' AND e.at >= '2026-12-19T00:00:00Z' AND e.at < '2026-12-21T00:00:00Z'
  AND EXISTS (
    SELECT 1 FROM audit_log a
    WHERE a.action = 'server.dev_query' AND a.after ? 'error' AND a.at BETWEEN e.at - interval '10 seconds' AND e.at + interval '10 seconds'
  );
