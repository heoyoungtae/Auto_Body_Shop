-- 대표 2026-12-09 "앱의 모든 설정을 이력관리하고 롤백": 회사 설정을 바꿀 때마다 바꾸기 전 값을 남기고, 한 건씩 또는 특정 시점으로 되돌린다(설정 › 바꾼 이력).
-- 설정은 50곳이 넘는 화면이 저마다 저장하므로, 빠지지 않게 DB 가 바뀔 때 스스로 남긴다(app_config·정책값·업체 단가·보험사·지점·작업장·휴무일·문자 설정).
-- 표·함수·트리거를 더하기만 한다(이전 버전으로 되돌려도 기록이 더 쌓일 뿐 앱은 그대로 돈다).
CREATE TABLE IF NOT EXISTS "setting_change" (
	"id" serial PRIMARY KEY NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"area" text NOT NULL,
	"key" text NOT NULL,
	"before" jsonb,
	"after" jsonb,
	"actor_id" uuid,
	"kind" text DEFAULT 'change' NOT NULL,
	"revert_of" integer,
	"meta" jsonb
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "setting_change_key_idx" ON "setting_change" USING btree ("area", "key", "at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "setting_change_at_idx" ON "setting_change" USING btree ("at");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "setting_mark" (
	"id" serial PRIMARY KEY NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"name" text NOT NULL,
	"actor_id" uuid
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "setting_track" (
	"pattern" text PRIMARY KEY NOT NULL,
	"mode" text DEFAULT 'track' NOT NULL,
	"keep" text[] DEFAULT '{}' NOT NULL,
	"ignore" text[] DEFAULT '{}' NOT NULL,
	"secret" text[] DEFAULT '{}' NOT NULL,
	"note" text DEFAULT '' NOT NULL
);--> statement-breakpoint
-- 점 경로 하나를 지우거나(del) 지문으로 바꾼다(mask). '*' = 배열의 모든 항목·객체의 모든 값
CREATE OR REPLACE FUNCTION setting_path_op(j jsonb, p text[], op text) RETURNS jsonb LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE
	head text;
	rest text[];
	v jsonb;
	res jsonb;
BEGIN
	IF j IS NULL OR p IS NULL OR array_length(p, 1) IS NULL THEN
		RETURN j;
	END IF;
	head := p[1];
	rest := p[2:array_length(p, 1)];
	IF head = '*' THEN
		IF jsonb_typeof(j) = 'array' THEN
			SELECT COALESCE(jsonb_agg(setting_path_op(e, rest, op) ORDER BY n), '[]'::jsonb) INTO res FROM jsonb_array_elements(j) WITH ORDINALITY AS t(e, n);
			RETURN res;
		ELSIF jsonb_typeof(j) = 'object' THEN
			SELECT COALESCE(jsonb_object_agg(t.k, setting_path_op(t.v, rest, op)), '{}'::jsonb) INTO res FROM jsonb_each(j) AS t(k, v);
			RETURN res;
		END IF;
		RETURN j;
	END IF;
	IF jsonb_typeof(j) <> 'object' OR NOT (j ? head) THEN
		RETURN j;
	END IF;
	IF array_length(rest, 1) IS NULL THEN
		IF op = 'del' THEN
			RETURN j - head;
		END IF;
		v := j -> head;
		IF v = 'null'::jsonb OR v = '""'::jsonb THEN
			RETURN j;
		END IF;
		RETURN jsonb_set(j, ARRAY[head], to_jsonb('secret:' || left(md5(v::text), 12)));
	END IF;
	RETURN jsonb_set(j, ARRAY[head], setting_path_op(j -> head, rest, op));
END $$;--> statement-breakpoint
-- 기록할 모양으로: keep 칸만 남기고, ignore 칸은 빼고, secret 칸은 지문으로. 빈 객체는 '없음'
CREATE OR REPLACE FUNCTION setting_clean(j jsonb, keep text[], ign text[], sec text[]) RETURNS jsonb LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE
	r jsonb := j;
	x text;
BEGIN
	IF j IS NULL THEN
		RETURN NULL;
	END IF;
	IF keep IS NOT NULL AND array_length(keep, 1) IS NOT NULL AND jsonb_typeof(j) = 'object' THEN
		SELECT COALESCE(jsonb_object_agg(t.k, t.v), '{}'::jsonb) INTO r FROM jsonb_each(j) AS t(k, v) WHERE t.k = ANY(keep);
	END IF;
	FOREACH x IN ARRAY COALESCE(ign, '{}'::text[]) LOOP
		r := setting_path_op(r, string_to_array(x, '.'), 'del');
	END LOOP;
	FOREACH x IN ARRAY COALESCE(sec, '{}'::text[]) LOOP
		r := setting_path_op(r, string_to_array(x, '.'), 'mask');
	END LOOP;
	IF r = '{}'::jsonb THEN
		RETURN NULL;
	END IF;
	RETURN r;
END $$;--> statement-breakpoint
-- 누가: 되돌리기는 setting.actor(트랜잭션 안), 나머지는 그 줄의 바꾼 사람 칸
CREATE OR REPLACE FUNCTION setting_actor(fallback text) RETURNS uuid LANGUAGE plpgsql STABLE AS $$
DECLARE
	a text := NULLIF(current_setting('setting.actor', true), '');
BEGIN
	IF a IS NULL THEN
		a := NULLIF(fallback, '');
	END IF;
	IF a IS NULL OR a !~ '^[0-9a-fA-F-]{36}$' THEN
		RETURN NULL;
	END IF;
	RETURN a::uuid;
END $$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION setting_cfg_log() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
	k text;
	t record;
	got boolean;
	b jsonb;
	a jsonb;
	rv text := NULLIF(current_setting('setting.revert', true), '');
BEGIN
	IF TG_OP = 'DELETE' THEN
		k := OLD.key;
	ELSE
		k := NEW.key;
	END IF;
	SELECT * INTO t FROM setting_track WHERE k LIKE setting_track.pattern ORDER BY length(setting_track.pattern) DESC LIMIT 1;
	got := FOUND;
	IF got AND t.mode = 'skip' THEN
		RETURN NULL;
	END IF;
	IF TG_OP <> 'INSERT' THEN
		b := OLD.data;
	END IF;
	IF TG_OP <> 'DELETE' THEN
		a := NEW.data;
	END IF;
	IF got THEN
		b := setting_clean(b, t.keep, t.ignore, t.secret);
		a := setting_clean(a, t.keep, t.ignore, t.secret);
	ELSE
		b := setting_clean(b, NULL, NULL, NULL);
		a := setting_clean(a, NULL, NULL, NULL);
	END IF;
	IF b IS NOT DISTINCT FROM a THEN
		RETURN NULL;
	END IF;
	INSERT INTO setting_change ("area", "key", "before", "after", "actor_id", "kind", "revert_of")
	VALUES ('cfg', k, b, a, setting_actor(CASE WHEN TG_OP = 'DELETE' THEN NULL ELSE NEW.updated_by::text END),
		CASE WHEN rv IS NULL THEN 'change' ELSE 'revert' END, CASE WHEN rv ~ '^[0-9]+$' THEN rv::integer END);
	RETURN NULL;
END $$;--> statement-breakpoint
CREATE OR REPLACE TRIGGER "setting_cfg_log" AFTER INSERT OR UPDATE OR DELETE ON "app_config" FOR EACH ROW EXECUTE FUNCTION setting_cfg_log();--> statement-breakpoint
-- 한 줄이 설정 하나인 표: TG_ARGV[0] = 열쇠 칸, TG_ARGV[1] = 비밀 칸(쉼표). 시각 칸은 빼고 비교한다
CREATE OR REPLACE FUNCTION setting_row_log() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
	pk text := TG_ARGV[0];
	sec text[] := string_to_array(COALESCE(TG_ARGV[1], ''), ',');
	b jsonb;
	a jsonb;
	x text;
	rv text := NULLIF(current_setting('setting.revert', true), '');
	who jsonb;
BEGIN
	IF TG_OP <> 'INSERT' THEN
		b := to_jsonb(OLD) - 'updated_at' - 'created_at';
	END IF;
	IF TG_OP <> 'DELETE' THEN
		a := to_jsonb(NEW) - 'updated_at' - 'created_at';
	END IF;
	FOREACH x IN ARRAY sec LOOP
		b := setting_path_op(b, ARRAY[x], 'mask');
		a := setting_path_op(a, ARRAY[x], 'mask');
	END LOOP;
	IF b IS NOT DISTINCT FROM a THEN
		RETURN NULL;
	END IF;
	who := COALESCE(a, '{}'::jsonb);
	INSERT INTO setting_change ("area", "key", "before", "after", "actor_id", "kind", "revert_of")
	VALUES (TG_TABLE_NAME, COALESCE(a, b) ->> pk, b, a, setting_actor(COALESCE(who ->> 'updated_by', who ->> 'changed_by', who ->> 'created_by')),
		CASE WHEN rv IS NULL THEN 'change' ELSE 'revert' END, CASE WHEN rv ~ '^[0-9]+$' THEN rv::integer END);
	RETURN NULL;
END $$;--> statement-breakpoint
CREATE OR REPLACE TRIGGER "setting_row_log" AFTER INSERT OR UPDATE OR DELETE ON "insurer" FOR EACH ROW EXECUTE FUNCTION setting_row_log('id');--> statement-breakpoint
CREATE OR REPLACE TRIGGER "setting_row_log" AFTER INSERT OR UPDATE OR DELETE ON "branch" FOR EACH ROW EXECUTE FUNCTION setting_row_log('id');--> statement-breakpoint
CREATE OR REPLACE TRIGGER "setting_row_log" AFTER INSERT OR UPDATE OR DELETE ON "workplace" FOR EACH ROW EXECUTE FUNCTION setting_row_log('id');--> statement-breakpoint
CREATE OR REPLACE TRIGGER "setting_row_log" AFTER INSERT OR UPDATE OR DELETE ON "messaging_config" FOR EACH ROW EXECUTE FUNCTION setting_row_log('kind', 'secrets');--> statement-breakpoint
-- 휴무일: 대표가 넣은 날만(공휴일 자동 받기가 다시 넣는 날은 설정이 아님)
CREATE OR REPLACE TRIGGER "setting_row_log_ins" AFTER INSERT ON "shop_day" FOR EACH ROW WHEN (NEW.created_by IS NOT NULL) EXECUTE FUNCTION setting_row_log('date');--> statement-breakpoint
CREATE OR REPLACE TRIGGER "setting_row_log_del" AFTER DELETE ON "shop_day" FOR EACH ROW WHEN (OLD.created_by IS NOT NULL) EXECUTE FUNCTION setting_row_log('date');--> statement-breakpoint
-- 정책값·공임 기준표(policy_setting)는 줄을 더해 쌓는다: 새 줄의 시행일에 쓰이던 값을 바꾸기 전 값으로
CREATE OR REPLACE FUNCTION setting_policy_log() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
	b jsonb;
	rv text := NULLIF(current_setting('setting.revert', true), '');
BEGIN
	SELECT p.value INTO b FROM policy_setting p WHERE p.key = NEW.key AND p.id <> NEW.id AND p.effective_from <= NEW.effective_from ORDER BY p.effective_from DESC, p.created_at DESC LIMIT 1;
	INSERT INTO setting_change ("area", "key", "before", "after", "actor_id", "kind", "revert_of", "meta")
	VALUES ('policy', NEW.key, b, NEW.value, setting_actor(NEW.changed_by::text),
		CASE WHEN rv IS NULL THEN 'change' ELSE 'revert' END, CASE WHEN rv ~ '^[0-9]+$' THEN rv::integer END,
		jsonb_build_object('from', NEW.effective_from, 'reason', NEW.reason));
	RETURN NULL;
END $$;--> statement-breakpoint
CREATE OR REPLACE TRIGGER "setting_policy_log" AFTER INSERT ON "policy_setting" FOR EACH ROW EXECUTE FUNCTION setting_policy_log();--> statement-breakpoint
-- 업체 단가표(partner_rate)도 줄을 더해 쌓는다. 열쇠 = 업체|코드|국산·수입. 값이 비면(null) '단가 없음'
CREATE OR REPLACE FUNCTION setting_partner_log() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
	b jsonb;
	found_prev boolean;
	rv text := NULLIF(current_setting('setting.revert', true), '');
BEGIN
	SELECT to_jsonb(p.value_won), true INTO b, found_prev FROM partner_rate p
	WHERE p.customer_id = NEW.customer_id AND p.code = NEW.code AND p.origin = NEW.origin AND p.id <> NEW.id AND p.effective_from <= NEW.effective_from
	ORDER BY p.effective_from DESC, p.created_at DESC LIMIT 1;
	INSERT INTO setting_change ("area", "key", "before", "after", "actor_id", "kind", "revert_of", "meta")
	VALUES ('partner_rate', NEW.customer_id::text || '|' || NEW.code || '|' || NEW.origin, CASE WHEN found_prev THEN COALESCE(b, 'null'::jsonb) END, to_jsonb(NEW.value_won),
		setting_actor(NEW.changed_by::text), CASE WHEN rv IS NULL THEN 'change' ELSE 'revert' END, CASE WHEN rv ~ '^[0-9]+$' THEN rv::integer END,
		jsonb_build_object('from', NEW.effective_from, 'reason', NEW.reason));
	RETURN NULL;
END $$;--> statement-breakpoint
CREATE OR REPLACE TRIGGER "setting_partner_log" AFTER INSERT ON "partner_rate" FOR EACH ROW EXECUTE FUNCTION setting_partner_log();--> statement-breakpoint
-- 키별 기록 규칙. '%' = 그 밖의 모든 키(기준 묶음 안 '바꾼 이력' 칸은 겹치므로 뺀다)
INSERT INTO "setting_track" ("pattern", "mode", "keep", "ignore", "secret", "note") VALUES
	('%', 'track', '{}', '{history}', '{}', '그 밖의 설정 전부'),
	('ui.user:%', 'skip', '{}', '{}', '{}', '직원 각자의 화면 설정'),
	('ui.fold:%', 'skip', '{}', '{}', '{}', '직원 각자의 패널 접기'),
	('menu.fav:%', 'skip', '{}', '{}', '{}', '직원 각자의 메뉴 즐겨찾기'),
	('menu.use:%', 'skip', '{}', '{}', '{}', '직원 각자의 메뉴 쓴 횟수'),
	('aos-est:%', 'skip', '{}', '{}', '{}', '직원 각자의 AOS 견적 붙여넣기'),
	('aos-paid:%', 'skip', '{}', '{}', '{}', '직원 각자의 AOS 지급 붙여넣기'),
	('carbook_vapid', 'skip', '{}', '{}', '{}', '앱이 만든 푸시 열쇠'),
	('virus_scan', 'skip', '{}', '{}', '{}', '바이러스 검사 진행 상태'),
	('floor-state', 'skip', '{}', '{}', '{}', '배치도 머묾·빈 방 상태'),
	('floor-learn', 'skip', '{}', '{}', '{}', '배치도가 배운 것'),
	('floor-place', 'skip', '{}', '{}', '{}', '차를 놓은 자리(업무 기록)'),
	('sheet.lab.runs', 'skip', '{}', '{}', '{}', '판금 판정 시험 기록'),
	('work.parts_convert', 'skip', '{}', '{}', '{}', '파츠×작업 바꾸기 진행 상태'),
	('holiday.official', 'skip', '{}', '{}', '{}', '받아 온 공휴일 목록'),
	('site_seed_%', 'skip', '{}', '{}', '{}', '홈페이지 처음 글 넣은 기록'),
	('policy.check', 'skip', '{}', '{}', '{}', '정책값 점검 기록'),
	('std_rev_no_training', 'skip', '{}', '{}', '{}', '개정 교육 닫은 날(업무 기록)'),
	('estimate.rule_requests', 'skip', '{}', '{}', '{}', '직원이 올린 규칙 요청(업무 기록)'),
	('tv', 'skip', '{}', '{}', '{}', 'TV 현황판 링크 열쇠'),
	('tv-techbay', 'skip', '{}', '{}', '{}', 'TV 현황판 링크 열쇠'),
	('server_ops', 'track', '{auto}', '{}', '{}', '서버: 자동 올리기 설정만(나머지는 상태)'),
	('techbay-health', 'track', '{at}', '{}', '{}', '연결 점검 시각만'),
	('security', 'track', '{geoOn}', '{}', '{}', '외국 접속 막기만(막은 주소는 상태)'),
	('holiday.sync', 'track', '{keyEnc}', '{}', '{keyEnc}', '공휴일 인증키(비밀)'),
	('law.watch', 'track', '{keyEnc}', '{}', '{keyEnc}', '법령 인증키(비밀)'),
	('bankfeed', 'track', '{accounts,tokenEnc}', '{}', '{tokenEnc}', '통장·카드 목록과 문자 전달 열쇠(비밀)'),
	('techbay', 'track', '{}', '{history,pending,missed,sessionEnc,watch.seen,watch.fresh,watch.error,watch.shapeMsg,watch.fails,watch.lastTry,watch.lastOk,watch.lastState}', '{}', '테크베이: 읽은 상태는 뺌'),
	('techbay-rsc', 'track', '{}', '{history,tokenEnc,lastOk,lastError,filled,lastFillTry,loginBlock,followState,followBackfilled,followMissing}', '{passwordEnc}', '관제: 읽은 상태는 빼고 비밀번호는 비밀'),
	('domain', 'track', '{}', '{history,info,tokenPending,tokenResult}', '{accounts.*.pwEnc}', '도메인: 확인 상태는 빼고 비밀번호는 비밀'),
	('tax', 'track', '{}', '{history}', '{bankAccountEnc}', '세금 형태: 계좌 번호는 비밀'),
	('recurring_expenses', 'track', '{}', '{items.*.lastYm,items.*.lastWon}', '{}', '정기 지출: 지난 결의 기록은 뺌'),
	('attendance%', 'track', '{}', '{tv}', '{}', '출퇴근 장소: TV 가 잡은 주소는 뺌'),
	('learn.classify', 'track', '{}', '{history,learned,at,replay}', '{}', '배운 것: 켬·기준·고친 것만(배운 답은 매일 바뀜)')
ON CONFLICT ("pattern") DO NOTHING;--> statement-breakpoint
INSERT INTO "setting_mark" ("name") VALUES ('기록 시작(이 앞은 되돌릴 수 없음)');
