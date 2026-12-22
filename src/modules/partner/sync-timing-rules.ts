// 동기화 시간(대표 2026-12-11 "상호 동기화 시간 기준은 설정에서 관리", "자원을 낭비하지 않도록 바뀐 것만").
// 상품화 앱·관제를 읽는 간격을 한곳에 모은다. 근무 시간(영업일의 정한 시각 사이)엔 짧게, 그 밖엔 길게(0=안 읽음).
// 읽기가 자꾸 실패하면 간격을 두 배씩(최대 8배) 늘려 상대 서버를 두드리지 않는다.
// 계산만 하는 곳(화면·서버 함께). 저장·읽기는 sync-timing.ts
//
// 동기화 공통 기준(대표 2026-12-11 "두 스레드가 같은 기준으로", "동기화되는 모든 곳에 다 적용") — 상품화·관제와 오가는 모든 곳이 따른다:
//  1. 바뀐 것만 오간다: 읽은 내용 지문이 그대로면 우리 쪽에 다시 쓰지 않는다. 목록의 바뀐 표시(listMark)가 달라지면 곧바로 상세를 읽고,
//     같아도 '결과보고서 다시 읽기' 간격마다는 읽는다(표시 칸을 실제 응답으로 확인하지 못해, 점검 ①).
//  2. 같은 파일·같은 항목은 상대 번호로 알아본다(사진·동영상=상품화 파일 번호, 차=관제 차 번호). 이미 가진 번호는 다시 받지 않는다.
//  3. 간격은 이 설정(설정 › 테크베이 › 동기화 시간) 한곳에서만 정한다. 다른 곳에 따로 간격을 두지 않는다
//     (상품화 새 주문 감시·관제 차량 정보 채우기·배치도 알림 간격도 점검 ⑧에서 이곳으로 옮김).
//     같은 1분 틱 안에서 같은 상품화 목록은 한 번만 읽는다(service.ts briefs, 점검 ⑧ 목록 이중 읽기).
//     사진·동영상 받기는 주문 상태 읽기(spState)가 결과보고서가 바뀐 것을 찾았을 때만 이어서 한다(따로 간격 없음).
//  4. 보내기는 우리 앱에서 바뀐 것만, 누른 즉시(관제) 또는 다음 1분 틱(상품화)에.
//  5. 지우기: 누가 빼나는 설정 › 작업장 태블릿 '사진 빼기'(대표 2026-12-11). 우리에서 빼면 상대에서도 빼고(상대에서 받은 것은 보내기가 켜져 있을 때만), 상대에서 빠지면 우리도 뺀다.
//     빼기 전에는 늘 확인 창. 상품화 완료·출고된 차는 고치기·빼기 모두 막는다.
//  6. 실패가 이어지면 간격을 늘리고(slowed), 다시 되면 원래대로.

/** 근무 시간 간격·쉬는 시간 간격(분). 0 = 그 시간엔 읽지 않음 */
export type Pace = { work: number; off: number };
export type SyncTiming = {
  /** 근무 시간(영업일, 이 시각 사이) */
  from: string;
  to: string;
  /** 상품화 주문 상태 읽기(목록 두 개 + 바뀐 주문만 상세) */
  spState: Pace;
  /** 상태가 그대로인 입고완료 주문 결과보고서를 다시 읽는 간격(목록의 바뀐 표시가 같아도 이 간격마다 한 번) */
  spDetail: Pace;
  /** 관제 공정·자리 읽기 */
  rsc: Pace;
  /** 상품화 새 주문 감시(상품화접수 목록, 알림 시간·받을 사람은 상품화 접수 감시 탭) */
  spNew: Pace;
  /** 관제 차량 정보 채우기(입고완료 뒤 정한 시간 안의 차만) */
  rscFill: Pace;
  /** 배치도 머묾·빈 방 알림 살펴보기(알림 시각은 배치도 설정) */
  floor: Pace;
  /** 한 번에 상세를 읽는 주문 수(나머지는 다음 차례) */
  batch: number;
  /** 실패하면 간격 늘리기 */
  slow: boolean;
  /** 관제 상세도 우리 칸도 그대로일 때 우리 칸을 다시 맞추는 간격(분, 대표 2026-12-22: 코드에 박혀 있던 30분을 설정으로).
   *  관제나 우리 견적·칸 중 하나라도 바뀌면 이 간격과 상관없이 바로 맞춘다. 0 = 그대로일 땐 다시 맞추지 않음 */
  again: number;
  /** 빠른 확인(대표 2026-12-12 "상품앱과 관제도 1초처럼", "상호 부담이 없어야"): 근무 시간에만, 진행 중인 차가 있을 때만,
   *  우리 서버 한 곳이 가벼운 주소 하나만 읽고 바뀐 것이 보이면 그 차·주문만 곧바로 읽는다. 초, 0=끔 */
  fast: FastSync;
};
export type FastSync = {
  /** 관제 작업 보드 확인 간격(초) */
  rsc: number;
  /** 상품화 단계별 건수 확인 간격(초) */
  sp: number;
  /** 한 시간에 확인하는 최대 횟수(관제·상품화 따로). 넘으면 그 시간 남은 동안은 평소 간격만 */
  hour: number;
};
export const FAST_LIMIT = { rsc: [5, 300], sp: [10, 600], hour: [30, 2000] } as const;
export const FAST_DEFAULTS: FastSync = { rsc: 10, sp: 30, hour: 400 };
export type SyncKind = "spState" | "spDetail" | "rsc" | "spNew" | "rscFill" | "floor";
export const SYNC_KINDS: SyncKind[] = ["spNew", "spState", "spDetail", "rsc", "rscFill", "floor"];
/** 예전엔 각 화면에 따로 있던 간격(점검 ⑧에서 이곳으로 옮김). 동기화 시간에 아직 값이 없으면 예전 값을 근무·쉬는 시간 모두에 쓴다 */
export type LegacyEvery = Partial<Record<"spNew" | "rscFill" | "floor", number>>;

/** 가장 짧은 간격(분): 상대 서버를 너무 자주 두드리지 않게 */
export const SYNC_MIN = 2;
export const SYNC_MAX = 240;
export const SYNC_DEFAULTS: SyncTiming = {
  from: "08:00",
  to: "19:00",
  spState: { work: 5, off: 60 },
  spDetail: { work: 5, off: 0 },
  rsc: { work: 3, off: 30 },
  spNew: { work: 5, off: 5 },
  rscFill: { work: 10, off: 10 },
  floor: { work: 5, off: 5 },
  batch: 40,
  slow: true,
  again: 30,
  fast: FAST_DEFAULTS,
};
export const SYNC_LABEL: Record<SyncKind, string> = {
  spState: "상품화 주문 상태 읽기",
  spDetail: "상품화 결과보고서 다시 읽기",
  rsc: "관제 공정·자리 읽기",
  spNew: "상품화 새 주문 감시",
  rscFill: "관제 차량 정보 채우기",
  floor: "배치도 머묾·빈 방 살펴보기",
};

const HM = /^([01]\d|2[0-3]):[0-5]\d$/;
const pace = (v: unknown, d: number) => {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n) || n < 0) return d;
  if (n === 0) return 0;
  return Math.min(SYNC_MAX, Math.max(SYNC_MIN, n));
};
const paceOf = (v: unknown, d: Pace): Pace => {
  const o = (v ?? {}) as Partial<Pace>;
  return { work: pace(o.work, d.work), off: pace(o.off, d.off) };
};

const fastNum = (v: unknown, [lo, hi]: readonly [number, number], d: number, zero = true) => {
  const n = Math.round(Number(v));
  if (v === undefined || v === null || v === "" || !Number.isFinite(n) || n < 0) return d;
  if (n === 0 && zero) return 0;
  return Math.min(hi, Math.max(lo, n));
};
export function normFast(v: unknown): FastSync {
  const o = (v ?? {}) as Partial<FastSync>;
  const D = FAST_DEFAULTS;
  return { rsc: fastNum(o.rsc, FAST_LIMIT.rsc, D.rsc), sp: fastNum(o.sp, FAST_LIMIT.sp, D.sp), hour: fastNum(o.hour, FAST_LIMIT.hour, D.hour, false) };
}

export function normSync(raw: unknown, legacy: LegacyEvery = {}): SyncTiming {
  const r = (raw ?? {}) as Partial<SyncTiming>;
  const D = SYNC_DEFAULTS;
  const old = (k: keyof LegacyEvery): Pace => {
    const v = Number(legacy[k]);
    return Number.isFinite(v) && v > 0 ? { work: pace(v, D[k].work), off: pace(v, D[k].off) } : D[k];
  };
  const b = Math.round(Number(r.batch));
  return {
    from: typeof r.from === "string" && HM.test(r.from) ? r.from : D.from,
    to: typeof r.to === "string" && HM.test(r.to) ? r.to : D.to,
    spState: paceOf(r.spState, D.spState),
    spDetail: paceOf(r.spDetail, D.spDetail),
    rsc: paceOf(r.rsc, D.rsc),
    spNew: r.spNew ? paceOf(r.spNew, D.spNew) : old("spNew"),
    rscFill: r.rscFill ? paceOf(r.rscFill, D.rscFill) : old("rscFill"),
    floor: r.floor ? paceOf(r.floor, D.floor) : old("floor"),
    batch: Number.isFinite(b) && b >= 5 && b <= 200 ? b : D.batch,
    slow: typeof r.slow === "boolean" ? r.slow : D.slow,
    again: againOf(r.again, D.again),
    fast: normFast(r.fast),
  };
}

/** 다시 맞추기 간격(분): 0 또는 SYNC_MIN~SYNC_MAX */
const againOf = (v: unknown, d: number) => {
  const n = Math.round(Number(v));
  if (v === undefined || v === null || v === "" || !Number.isFinite(n) || n < 0) return d;
  if (n === 0) return 0;
  return Math.min(SYNC_MAX, Math.max(SYNC_MIN, n));
};

/** 저장 전 검사: 틀리면 까닭 글 */
export function checkSync(t: SyncTiming, input: Record<string, unknown>): string | null {
  for (const k of ["from", "to"] as const) if (!HM.test(String(input[k] ?? ""))) return "근무 시간은 08:00 처럼 적어 주세요";
  if (t.from >= t.to) return "근무 시간 끝이 시작보다 늦어야 합니다";
  for (const k of SYNC_KINDS) {
    if (input[k] === undefined) continue; // 안 보낸 줄은 저장된 값(normSync) 그대로
    const p = (input[k] ?? {}) as Record<string, unknown>;
    for (const w of ["work", "off"] as const) {
      const n = Number(p[w]);
      if (!Number.isInteger(n) || (n !== 0 && (n < SYNC_MIN || n > SYNC_MAX))) return `${SYNC_LABEL[k]} 간격은 0(안 읽음) 또는 ${SYNC_MIN}~${SYNC_MAX}분입니다`;
    }
  }
  if (t.spState.work === 0 && t.spState.off === 0 && t.spDetail.work + t.spDetail.off > 0) return "상품화 주문 상태를 읽지 않으면 결과보고서도 다시 읽지 않습니다. 결과보고서 간격도 0으로 두세요";
  const b = Number(input.batch);
  if (!Number.isInteger(b) || b < 5 || b > 200) return "한 번에 읽는 주문 수는 5~200입니다";
  if (input.again !== undefined) {
    const n = Number(input.again);
    if (!Number.isInteger(n) || (n !== 0 && (n < SYNC_MIN || n > SYNC_MAX))) return `관제 그대로일 때 다시 맞추기는 0(안 함) 또는 ${SYNC_MIN}~${SYNC_MAX}분입니다`;
  }
  if (input.fast !== undefined) {
    const f = (input.fast ?? {}) as Record<string, unknown>;
    const bad = (k: "rsc" | "sp", name: string) => {
      const n = Number(f[k]);
      const [lo, hi] = FAST_LIMIT[k];
      return !Number.isInteger(n) || (n !== 0 && (n < lo || n > hi)) ? `${name} 빠른 확인은 0(끔) 또는 ${lo}~${hi}초입니다` : null;
    };
    const e = bad("rsc", "관제") ?? bad("sp", "상품화");
    if (e) return e;
    const h = Number(f.hour);
    if (!Number.isInteger(h) || h < FAST_LIMIT.hour[0] || h > FAST_LIMIT.hour[1]) return `빠른 확인 한도는 시간당 ${FAST_LIMIT.hour[0]}~${FAST_LIMIT.hour[1]}번입니다`;
  }
  return null;
}

/** 근무 시간인가: 영업일이고 from 이상 to 미만(서울 시각 "HH:MM") */
export const isWorkTime = (t: SyncTiming, hm: string, businessDay: boolean) => businessDay && hm >= t.from && hm < t.to;

/** 지금 쓸 간격(분, 0=안 읽음) */
export const paceNow = (t: SyncTiming, kind: SyncKind, work: boolean) => (work ? t[kind].work : t[kind].off);

/** 실패가 이어질 때 늘린 간격: 두 번째 실패부터 2·4·8배, 최대 SYNC_MAX 와 원래 간격 중 큰 값 */
export function slowed(t: SyncTiming, minutes: number, fails: number) {
  if (!t.slow || minutes <= 0 || fails < 2) return minutes;
  return Math.min(Math.max(SYNC_MAX, minutes), minutes * 2 ** Math.min(fails - 1, 3));
}

/** 지금 읽을 차례인가. last: 마지막으로 읽기 시작한 때 */
export function isDue(t: SyncTiming, kind: SyncKind, work: boolean, last: string | null | undefined, fails: number, now: Date) {
  const m = slowed(t, paceNow(t, kind, work), fails);
  if (m <= 0) return false;
  if (!last) return true;
  return now.getTime() - Date.parse(last) >= m * 60_000 - 20_000;
}

/** 다음 읽을 때(화면 표시). 안 읽는 시간대면 null */
export function nextAt(t: SyncTiming, kind: SyncKind, work: boolean, last: string | null | undefined, fails: number, now: Date): Date | null {
  const m = slowed(t, paceNow(t, kind, work), fails);
  if (m <= 0) return null;
  if (!last) return now;
  const at = new Date(Date.parse(last) + m * 60_000);
  return at < now ? now : at;
}

/** 상품화 목록 줄에서 '바뀐 표시'(판 번호·고친 시각)를 찾는다. 없으면 "" → 시간으로만 다시 읽음 */
export function listMark(row: Record<string, unknown> | null | undefined): string {
  if (!row) return "";
  for (const k of ["revision", "updated_at", "modified_at", "updatedAt", "modifiedAt", "last_modified"]) {
    const v = row[k];
    if (typeof v === "number" || (typeof v === "string" && v)) return `${k}:${v}`;
  }
  return "";
}
