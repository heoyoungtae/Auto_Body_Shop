import { josa } from "@/modules/platform/josa";
// 근로계약서(F-11-01, 고용노동부 표준근로계약서 기준)와 정보보호 서약서(F-13-02)·퇴직 비밀유지 확인서(F-13-03) 규칙.
// 화면과 서버가 같이 쓴다(DB 없음). 법 근거: 근로기준법 제17조(서면 명시·교부), 제50조(40시간), 제54조(휴게),
// 제55조(주휴), 최저임금법 제6조, 기간제법 제4조(2년)·제6조(단시간 초과근로 가산).

export const DOC_KINDS = {
  contract: { label: "근로계약서", form: "F-11-01" },
  pledge_join: { label: "정보보호·비밀유지 서약서", form: "F-13-02" },
  pledge_leave: { label: "퇴직 비밀유지 확인서", form: "F-13-03" },
  rules_ack: { label: "취업규칙 확인서", form: "HR-RULES" },
  jd_ack: { label: "직무기술서 확인서", form: "F-11-08" },
} as const;
export type DocKind = keyof typeof DOC_KINDS;
export const isDocKind = (s: string): s is DocKind => s in DOC_KINDS;

export const DOC_STATUS = { draft: "작성 중", ready: "서명 대기", signed: "서명 완료", cancelled: "취소" } as const;

export const CONTRACT_TYPES = {
  regular: "기간의 정함이 없는 근로자(정규직)",
  fixed: "기간의 정함이 있는 근로자(기간제)",
  part: "단시간 근로자",
} as const;
export type ContractType = keyof typeof CONTRACT_TYPES;

export const PAY_TYPES = { monthly: "월급", hourly: "시급" } as const;
export const PAY_METHODS = { account: "근로자 명의 예금통장에 입금", direct: "근로자에게 직접 지급" } as const;
export const INSURANCES = { employment: "고용보험", accident: "산재보험", pension: "국민연금", health: "건강보험" } as const;
export const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"] as const;

/** kids: 보육수당의 6세 이하 자녀 수(2026년부터 자녀 1명당 월 한도, 소득세법 제12조 제3호 머목) */
export type Allowance = { name: string; amount: number; kids?: number };

/**
 * 기타 급여 고르기(대표 2026-12-23): 자주 주는 수당은 이름을 고정해 체크만 한다. 이름이 고정이라 급여 계산이 비과세 종류를 바로 안다.
 * tf: 비과세 종류(없으면 과세), perKid: 자녀 수만큼 한도
 */
export const PRESET_ALLOWANCES = [
  { key: "meal", name: "식대", tf: "meal", note: "비과세 월 {cap}까지(회사가 식사를 현물로 주지 않을 때)" },
  { key: "car", name: "자가운전보조금", tf: "car", note: "비과세 월 {cap}까지(본인 명의·부부 공동명의 차를 직접 운전해 업무에 쓸 때)" },
  { key: "childcare", name: "보육수당", tf: "childcare", perKid: true, note: "6세 이하 자녀 1명당 비과세 월 {cap}(2026년부터 자녀 수만큼)" },
  { key: "commute", name: "교통비", tf: null, note: "과세(출퇴근 교통비는 비과세 아님)" },
] as const;
export type PresetKey = (typeof PRESET_ALLOWANCES)[number]["key"];
export const presetOf = (name: string) => PRESET_ALLOWANCES.find((p) => p.name === name.trim());

/** 화면·서버가 같이 쓰는 기타 급여 읽기: 고른 수당(pre 체크 값 + pre_키_amt·pre_childcare_kids) + 그 밖의 수당 3줄(allowName0~2) */
export function readAllowances(get: (name: string) => string, picked: string[]): Allowance[] {
  const num = (n: string) => Number(get(n).replace(/[^\d]/g, "")) || 0;
  const out: Allowance[] = [];
  for (const p of PRESET_ALLOWANCES) {
    if (!picked.includes(p.key)) continue;
    const a: Allowance = { name: p.name, amount: num(`pre_${p.key}_amt`) };
    if ("perKid" in p && p.perKid) a.kids = num(`pre_${p.key}_kids`);
    out.push(a);
  }
  for (const i of [0, 1, 2]) {
    const name = get(`allowName${i}`).trim();
    const amount = num(`allowAmount${i}`);
    if (name || amount) out.push({ name, amount });
  }
  return out;
}

/** 화면·서버가 같이 쓰는 토요일 근무 읽기(satCycle 비면 없음) */
export function readSatWork(get: (name: string) => string): SatWork | undefined {
  const cycle = get("satCycle");
  if (!(cycle in SAT_CYCLES)) return undefined;
  return { cycle: cycle as SatWork["cycle"], start: get("satStart"), end: get("satEnd"), breakStart: get("satBreakStart"), breakEnd: get("satBreakEnd") };
}

/** 소정근로시간 밖에 정해 두고 하는 토요일 근무(대표 2026-12-23 '격주 토요일'). 주 40시간을 넘기므로 연장근로(휴무일 근로)로 본다 */
export const SAT_CYCLES = { alt: "격주", every: "매주" } as const;
export type SatWork = { cycle: keyof typeof SAT_CYCLES; start: string; end: string; breakStart: string; breakEnd: string };
/** 한 달 평균 토요일 수: 1년 52.14주 ÷ 12달(격주는 그 절반) */
const SAT_PER_MONTH = { alt: 365 / 7 / 12 / 2, every: 365 / 7 / 12 } as const;
export type ContractTerms = {
  contractType: ContractType;
  startOn: string;
  endOn: string;
  place: string;
  duties: string;
  workDays: number[];
  workStart: string;
  workEnd: string;
  breakStart: string;
  breakEnd: string;
  holiday: number;
  payType: keyof typeof PAY_TYPES;
  basePay: number;
  allowances: Allowance[];
  bonus: string;
  payDay: number;
  payMethod: keyof typeof PAY_METHODS;
  insurances: string[];
  extra: string;
  /** 저장할 때 정책값으로 정해 고정한다 */
  annualText?: string;
  /**
   * 고정 연장근로수당(포괄 약정, 대표 결정 2026-11-25): 월 약정 평일 연장시간. 0·없음 = 실제 시간만 계산.
   * 금액은 저장할 때 통상시급 × 시간 × 배수(5명 이상 1.5)로 정해 고정한다. 통상시급·최저임금 계산에는 넣지 않는다.
   * 실제 연장수당이 이보다 많으면 그 달 차액을 더 주고, 적어도 깎지 않는다(급여 계산 computeSlip).
   */
  fixedOtHours?: number;
  fixedOtAmount?: number;
  /** 저장할 때 쓴 연장 1시간 금액(설정 '연장근로수당 시간당 금액'). 없으면 통상시급 × 가산으로 정한 것 */
  fixedOtRate?: number;
  /** 저장할 때 설정 '고정 연장 금액을 기본급으로 보기'가 켜져 있었는지. 계약서 문구가 급여 계산과 같게 바뀐다 */
  fixedOtAsBase?: boolean;
  /** 저장할 때 설정 '4대 보험 근로자 몫 회사 부담'·'소득세 근로자 몫 회사 부담'(대표 2026-12-23 계약서에 명시) */
  insByCompany?: boolean;
  taxByCompany?: boolean;
  /**
   * 관리·감독 업무 종사자(근로기준법 제63조 4호·시행령 제34조, 대표 2026-12-23 허준수). 있으면 근로시간·휴게·휴일 규정 적용 제외 →
   * 연장·휴일 근로수당 없음, 야간 가산은 지급. 고정 연장·토요일 근무 칸은 쓰지 않는다. duties: 맡은 관리·감독 업무
   */
  supervisor?: { duties: string };
  /** 연말정산 환급금은 회사에 돌려주고 추가 납부액은 회사가 냄(대표 2026-12-23) */
  yearEndByCompany?: boolean;
  /** 소정근로시간 밖 토요일 근무. 있으면 그 월 시간(satOtHours)을 fixedOtHours에 더해 고정 연장근로수당으로 준다 */
  satWork?: SatWork;
  /** 토요일 근무 월 환산 시간(fixedOtHours 안에 든 몫). 저장할 때 정한다 */
  satOtHours?: number;
};

/** job: 직무기술서 확인서에 담는 직무 이름들(주 직무 + 겸직) */
export type PledgeTerms = { version: string; leftOn?: string; checks?: string[]; note?: string; job?: string[] };

export const JD_ACK_TEXT = "본인은 맡은 직무의 직무기술서(목적·주요 업무·자격·역량·견제 장치와 앱에서 하는 일)를 읽었고, 그 내용대로 일하겠습니다. 궁금한 점은 공장장이나 대표에게 물어 설명을 들었습니다.";

export const RULES_ACK_TEXT = "본인은 회사 취업규칙을 받아 끝까지 읽었고, 그 내용을 확인하였습니다. 궁금한 점은 회계 담당이나 대표에게 물어 설명을 들었습니다.";

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const HM = /^([01]\d|2[0-3]):([0-5]\d)$/;
const mins = (t: string) => {
  const m = HM.exec(t);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

/** 하루 근로시간(휴게 뺌)과 휴게 분 */
export function dailyHours(t: Pick<ContractTerms, "workStart" | "workEnd" | "breakStart" | "breakEnd">) {
  const s = mins(t.workStart);
  const e = mins(t.workEnd);
  if (s == null || e == null || e <= s) return null;
  let brk = 0;
  if (t.breakStart || t.breakEnd) {
    const bs = mins(t.breakStart);
    const be = mins(t.breakEnd);
    if (bs == null || be == null || be <= bs || bs < s || be > e) return null;
    brk = be - bs;
  }
  return { hours: (e - s - brk) / 60, breakMinutes: brk };
}

/** 토요일 근무 하루 시간과 월 환산 시간(소수 첫째 자리) */
export function satHours(w: SatWork | undefined) {
  if (!w || !(w.cycle in SAT_CYCLES)) return null;
  const d = dailyHours({ workStart: w.start, workEnd: w.end, breakStart: w.breakStart, breakEnd: w.breakEnd });
  if (!d) return null;
  return { daily: d.hours, breakMinutes: d.breakMinutes, monthly: Math.round(d.hours * SAT_PER_MONTH[w.cycle] * 10) / 10 };
}

/** 화면·서버가 같이 쓰는 관리·감독자 읽기(supervisor 체크 + supervisorDuties) */
export function readSupervisor(get: (name: string) => string, on: boolean): ContractTerms["supervisor"] {
  return on ? { duties: get("supervisorDuties").trim() } : undefined;
}

/** 입력한 평일 약정 연장시간에 토요일 근무 월 시간을 더해 fixedOtHours를 정한다(계약서 칸 → 저장 값). 관리·감독자는 둘 다 없음 */
export function withSat(t: ContractTerms, weekdayOt: number): ContractTerms {
  if (t.supervisor) {
    const r: ContractTerms = { ...t };
    delete r.satWork;
    delete r.satOtHours;
    delete r.fixedOtHours;
    return r;
  }
  const sat = satHours(t.satWork);
  const satH = sat?.monthly ?? 0;
  const total = Math.round(((weekdayOt > 0 ? weekdayOt : 0) + satH) * 10) / 10;
  const r: ContractTerms = { ...t, fixedOtHours: total || undefined, satOtHours: satH || undefined };
  if (!t.satWork) delete r.satWork;
  if (!satH) delete r.satOtHours;
  if (!total) delete r.fixedOtHours;
  return r;
}

/** 계약서 칸에 보일 평일 약정 연장시간(저장 값에서 토요일 몫을 뺌) */
export const weekdayOtOf = (t: ContractTerms) => Math.max(0, Math.round(((t.fixedOtHours ?? 0) - (t.satOtHours ?? 0)) * 10) / 10);

/** 월 소정근로시간(주휴 포함): (주 시간 + 주휴 시간) × 365 ÷ 7 ÷ 12. 주 15시간 미만은 주휴 없음 */
export function monthlyStdHours(weekly: number) {
  const paidHoliday = weekly >= 15 ? Math.min(8, (weekly / 40) * 8) : 0;
  return Math.round(((weekly + paidHoliday) * 365) / 7 / 12);
}

/** o.otAsBase: 고정 연장 금액을 기본급으로 보아 통상시급에 넣음(설정 '고정 연장 금액을 기본급으로 보기', 대표 2026-12-20) */
export function contractNumbers(t: ContractTerms, o: { otAsBase?: boolean } = {}) {
  const d = dailyHours(t);
  const daily = d?.hours ?? 0;
  const weekly = Math.round(daily * t.workDays.length * 100) / 100;
  const monthHours = monthlyStdHours(weekly);
  const fixed = t.allowances.reduce((a, x) => a + (x.amount || 0), 0) + (o.otAsBase && (t.fixedOtHours ?? 0) > 0 ? (t.fixedOtAmount ?? 0) : 0);
  const hourly = t.payType === "hourly" ? t.basePay : monthHours ? Math.floor((t.basePay + fixed) / monthHours) : 0;
  return { daily, breakMinutes: d?.breakMinutes ?? 0, weekly, monthHours, hourly, fixedAllowances: fixed };
}

/**
 * 고정 연장근로수당 금액(10원 아래 버림). otRate(설정 '연장근로수당 시간당 금액', 대표 2026-12-23 "시간당 27,000원")가 있으면
 * 그 금액 × 약정 시간, 0이면 통상시급(기본급 + 고정 수당, 고정 연장수당 제외) × 시간 × 가산.
 */
export function fixedOtPay(t: ContractTerms, legal5: boolean, otRate = 0) {
  const h = t.fixedOtHours ?? 0;
  if (!(h > 0)) return 0;
  if (otRate > 0) return Math.floor((otRate * h) / 10) * 10;
  const { hourly } = contractNumbers(t);
  return Math.floor((hourly * h * (legal5 ? 1.5 : 1)) / 10) * 10;
}

/** 계약서 본문에 적는 고정 연장 계산 근거 */
export const otRateOf = (t: ContractTerms) =>
  t.fixedOtRate ? `연장 1시간 ${t.fixedOtRate.toLocaleString("ko-KR")}원 × ${t.fixedOtHours}시간` : `통상시급 × ${t.fixedOtHours}시간 × 가산`;

/** 고정 연장 계산식 글(화면·검사 알림) */
export const fixedOtCalcText = (t: ContractTerms, legal5: boolean, otRate = 0) =>
  otRate > 0 ? `연장 1시간 ${otRate.toLocaleString("ko-KR")}원 × ${t.fixedOtHours}시간` : `통상시급 × ${t.fixedOtHours}시간 × ${legal5 ? 1.5 : 1}`;

/** 이름만 보고 연장수당을 고정 수당 칸에 넣었는지(통상시급이 부풀어 잘못 계산됨) */
export const OT_ALLOWANCE = /연장|시간외|오버타임|\bOT\b|야근|포괄/i;

const addYears = (iso: string, n: number) => {
  const [y, m, d] = iso.split("-").map(Number);
  return `${y + n}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
};

/**
 * 계약 내용 검사. 법을 어기는 값은 errors(저장 막음), 알아 둘 것은 warnings.
 * minWage: 그 해 최저임금(시급), legal5: 상시 5명 이상(근로기준법 제50·53·54조 등 전부 적용)
 */
export function checkContract(t: ContractTerms, o: { minWage: number; legal5: boolean; fixedOtMax?: number; otRate?: number; asBase?: boolean; tfCap?: Record<"meal" | "car" | "childcare", number> }) {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!(t.contractType in CONTRACT_TYPES)) errors.push("계약 형태를 골라 주세요");
  if (!ISO.test(t.startOn)) errors.push("계약 시작일을 골라 주세요");
  if (t.contractType === "fixed") {
    if (!ISO.test(t.endOn)) errors.push("기간제는 계약 끝나는 날을 적어야 합니다");
    else if (t.endOn <= t.startOn) errors.push("계약 끝나는 날이 시작일보다 뒤여야 합니다");
    else if (t.endOn >= addYears(t.startOn, 2)) warnings.push("기간제 계약이 2년을 넘으면 기간의 정함이 없는 근로자로 봅니다(기간제법 제4조)");
  } else if (t.endOn && t.contractType === "regular") errors.push("정규직은 끝나는 날을 비워 둡니다(기간제면 계약 형태를 바꾸세요)");
  if (!t.place.trim()) errors.push("근무 장소를 적어 주세요");
  if (!t.duties.trim()) errors.push("업무 내용을 적어 주세요");
  if (!t.workDays.length) errors.push("근무 요일을 하나 이상 골라 주세요");
  if (t.workDays.includes(t.holiday)) errors.push(`주휴일(${WEEKDAYS[t.holiday] ?? "?"}요일)이 근무 요일에 들어 있습니다`);
  const d = dailyHours(t);
  if (!d) errors.push("시업·종업·휴게 시각을 확인해 주세요(휴게는 근무 시간 안에)");
  const n = contractNumbers(t);
  if (d) {
    const span = n.daily + d.breakMinutes / 60;
    // 제54조: 4시간에 30분, 8시간에 1시간 이상(근로시간 기준)
    const need = n.daily > 8 ? 60 : n.daily >= 4 ? 30 : 0;
    if (d.breakMinutes < need) errors.push(`하루 ${n.daily}시간 일하면 휴게가 ${need}분 이상이어야 합니다(근로기준법 제54조)`);
    if (n.daily > 8 || n.weekly > 40) {
      if (o.legal5) errors.push(`소정근로시간은 하루 8시간·주 40시간을 넘을 수 없습니다(지금 하루 ${n.daily}시간·주 ${n.weekly}시간, 근로기준법 제50조). 넘는 시간은 연장근로로 따로 신청합니다`);
      else warnings.push(`하루 ${n.daily}시간·주 ${n.weekly}시간입니다. 상시 5명 미만이라 제50조는 적용되지 않지만 건강을 위해 줄이는 것이 좋습니다`);
    }
    if (span > 13) warnings.push("출근부터 퇴근까지 13시간이 넘습니다");
  }
  if (t.contractType === "part") {
    if (n.weekly >= 40) errors.push("단시간 근로자는 통상 근로자(주 40시간)보다 짧게 일해야 합니다. 정규직·기간제로 고르세요");
    warnings.push("단시간 근로자가 소정근로시간을 넘겨 일하면 통상임금의 50% 이상을 더 줍니다(기간제법 제6조). 계약서에 적혀 나갑니다");
  }
  if (n.weekly > 0 && n.weekly < 15) warnings.push("주 15시간 미만이면 주휴일·연차·퇴직금이 적용되지 않습니다(근로기준법 제18조 3항)");
  if (!(t.payType in PAY_TYPES)) errors.push("임금 형태를 골라 주세요");
  if (!Number.isFinite(t.basePay) || t.basePay <= 0) errors.push("기본급(시급)을 적어 주세요");
  else if (n.hourly && n.hourly < o.minWage) {
    errors.push(
      t.payType === "hourly"
        ? `시급 ${t.basePay.toLocaleString("ko-KR")}원이 최저임금 ${o.minWage.toLocaleString("ko-KR")}원보다 적습니다(최저임금법 제6조)`
        : `월 ${(t.basePay + n.fixedAllowances).toLocaleString("ko-KR")}원 ÷ ${n.monthHours}시간 = 시간당 ${n.hourly.toLocaleString("ko-KR")}원으로 최저임금 ${o.minWage.toLocaleString("ko-KR")}원보다 적습니다. 월 ${(o.minWage * n.monthHours).toLocaleString("ko-KR")}원 이상이어야 합니다`,
    );
  }
  for (const a of t.allowances) if (!a.name.trim() || !(a.amount > 0)) errors.push("수당은 이름과 금액을 둘 다 적거나 둘 다 비웁니다");
  for (const a of t.allowances)
    if (OT_ALLOWANCE.test(a.name)) errors.push(`'${a.name}'${josa(a.name, "은")} 고정 수당 칸이 아니라 '약정 연장시간' 칸에 시간으로 적습니다. 수당 칸에 넣으면 통상시급이 부풀어 연장수당이 잘못 계산됩니다`);
  if (t.supervisor) {
    if (!t.supervisor.duties) errors.push("관리·감독자로 정하려면 맡은 관리·감독 업무를 적어 주세요(예: 작업 배정·근태 승인·품질 관리)");
    if (t.fixedOtHours || t.satWork) errors.push("관리·감독자는 연장근로 규정이 적용되지 않아 약정 연장시간·토요일 근무를 넣지 않습니다");
    warnings.push(
      "관리·감독자 지위는 계약서 문구가 아니라 실제 근무 실태(노무관리 결정 참여, 출퇴근 재량, 지위에 맞는 대우, 실무 비중)로 판단합니다. 연장·휴일 근로수당은 주지 않고, 밤 10시~오전 6시 야간 가산은 줍니다",
    );
  }
  if (t.satWork) {
    const sat = satHours(t.satWork);
    if (!sat) errors.push("토요일 근무 시각을 확인해 주세요(시작·끝, 휴게는 근무 시간 안에)");
    else {
      if (t.workDays.includes(6)) errors.push("토요일이 근무 요일(소정근로)에 들어 있습니다. 소정근로시간 밖 토요일 근무로 넣으려면 근무 요일에서 토요일을 빼세요");
      if (t.holiday === 6) errors.push("토요일이 주휴일입니다. 주휴일 근무는 휴일근로라 고정 연장근로수당에 넣지 않습니다");
      const need = sat.daily > 8 ? 60 : sat.daily >= 4 ? 30 : 0;
      if (sat.breakMinutes < need) errors.push(`토요일 ${sat.daily}시간 일하면 휴게가 ${need}분 이상이어야 합니다(근로기준법 제54조)`);
      const weekOt = Math.max(0, n.daily * t.workDays.length - 40) + sat.daily;
      if (o.legal5 && weekOt > 12) errors.push(`토요일 근무를 넣으면 한 주 연장이 ${weekOt}시간으로 12시간을 넘습니다(근로기준법 제53조)`);
      if (sat.daily > 8) warnings.push(`토요일 하루 ${sat.daily}시간 중 8시간을 넘는 몫은 실제 근무에서 따로 따집니다`);
    }
  }
  for (const a of t.allowances) {
    const p = presetOf(a.name);
    if (p && "perKid" in p && p.perKid && !(Number(a.kids) >= 1)) errors.push(`${p.name}의 6세 이하 자녀 수를 적어 주세요`);
    if (p?.tf && o.tfCap) {
      const cap = o.tfCap[p.tf] * ("perKid" in p && p.perKid ? Math.max(1, a.kids ?? 1) : 1);
      if (a.amount > cap) warnings.push(`${p.name} 월 ${a.amount.toLocaleString("ko-KR")}원 중 비과세 한도 ${cap.toLocaleString("ko-KR")}원을 넘는 ${(a.amount - cap).toLocaleString("ko-KR")}원은 과세됩니다`);
    }
  }
  const ot = t.fixedOtHours ?? 0;
  if (ot) {
    const max = o.fixedOtMax ?? 52;
    if (!Number.isFinite(ot) || ot < 0) errors.push("약정 연장시간을 확인해 주세요");
    else if (ot > max) errors.push(`약정 연장시간은 월 ${max}시간까지입니다(주 12시간 한도, 정책값 '고정 연장 약정 상한')`);
    else {
      warnings.push(
        `고정 연장근로수당 월 ${fixedOtPay(t, o.legal5, o.otRate).toLocaleString("ko-KR")}원(${fixedOtCalcText(t, o.legal5, o.otRate)})은 약정 시간 안의 ${t.satOtHours ? `연장(평일 ${weekdayOtOf(t)}시간 + 토요일 근무 ${t.satOtHours}시간)` : "평일 연장"} 대가입니다. ${o.asBase ? "설정 '고정 연장 금액을 기본급으로 보기'가 켜져 있어 이 금액은 매달 고정으로 주고 통상임금에 넣으며, 그 밖에 승인받은 연장은 따로 줍니다" : "실제 연장이 더 많으면 그 달 차액을 더 주고, 적어도 깎지 않습니다. 연장은 지금처럼 미리 승인받습니다"}`,
      );
      const legalRate = n.hourly * (o.legal5 ? 1.5 : 1);
      if (o.otRate && o.otRate + 0.5 < legalRate)
        warnings.push(`연장 1시간 ${o.otRate.toLocaleString("ko-KR")}원이 이 계약의 법정 기준(통상시급 ${n.hourly.toLocaleString("ko-KR")}원 × ${o.legal5 ? 1.5 : 1} = ${Math.round(legalRate).toLocaleString("ko-KR")}원)보다 적습니다. 설정 › 인사 기준에서 확인하세요`);
      if (ot > 30) warnings.push("약정 시간이 많으면 실제로 덜 일한 달에도 다 줘야 합니다. 실제 평균보다 조금 낮게 잡는 편이 좋습니다");
    }
  }
  if (!Number.isInteger(t.payDay) || t.payDay < 1 || t.payDay > 31) errors.push("임금 지급일(1~31일)을 확인해 주세요");
  if (!(t.payMethod in PAY_METHODS)) errors.push("지급 방법을 골라 주세요");
  if (t.insurances.some((x) => !(x in INSURANCES))) errors.push("사회보험 항목을 확인해 주세요");
  if (!t.insurances.includes("accident")) warnings.push("산재보험은 근로자 1명 이상이면 모두 가입 대상입니다");
  return { errors, warnings, numbers: n };
}

export const fmtDays = (days: number[]) => {
  const s = [...days].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
  const run = s.length > 2 && s.every((d, i) => i === 0 || (d === (s[i - 1] + 1) % 7 && d !== 0) || (s[i - 1] === 6 && d === 0));
  return run ? `${WEEKDAYS[s[0]]}~${WEEKDAYS[s[s.length - 1]]}요일(주 ${s.length}일)` : `${s.map((d) => WEEKDAYS[d]).join("·")}요일(주 ${s.length}일)`;
};

// ── 정보보호 서약서(F-13-02)·퇴직 확인서(F-13-03) 문안: 표준서 STD-13 9절(v0.3)과 같게 유지 ──

export const PLEDGE_VERSION = "STD-13 v0.3";

export const PLEDGE_JOIN_ITEMS = [
  "업무 중 알게 된 고객의 개인정보(이름·연락처·차량번호·사고 내용 등)는 맡은 업무에만 쓰고, 다른 사람에게 알려 주거나 따로 적어 두지 않겠습니다.",
  "견적 단가·공임 기준표·거래처 단가와 계약 조건·보험사 협의 내용·직원 급여와 인사 기록·계정과 비밀번호 같은 '비밀' 정보를 허락 없이 밖으로 내보내지 않겠습니다.",
  "업무 자료와 사진을 개인 메신저·개인 클라우드·USB·개인 이메일로 옮기지 않고, 차량·고객 사진은 공업사 앱으로만 찍고 보관하겠습니다. 개인 SNS에 올리지 않겠습니다.",
  "내 계정과 비밀번호를 다른 사람과 같이 쓰지 않고, 자리를 비울 때는 화면을 잠그며, 출력물은 다 쓰면 파쇄함에 넣겠습니다.",
  "개인정보가 새거나 휴대폰·자료를 잃어버리는 등 사고를 알게 되면 바로 개인정보 보호책임자(대표)에게 알리겠습니다.",
  "개인정보 보호 교육(입사 때와 매년)을 받겠습니다.",
  "퇴직할 때 받은 자료·장비를 모두 돌려주고 개인 기기의 업무 자료를 지우며, 퇴직한 뒤에도 업무 중 알게 된 비밀을 지키겠습니다.",
  "이 서약을 어겨 회사나 고객에게 손해가 생기면 관련 법(개인정보 보호법, 부정경쟁방지법 등)과 취업규칙에 따른 책임을 지겠습니다.",
] as const;

export const LEAVE_CHECKS = {
  return_docs: "업무 자료·출력물·장비(열쇠·출입카드 등)를 모두 돌려주었습니다",
  delete_device: "개인 휴대폰·PC·클라우드에 남은 업무 사진과 자료를 지웠습니다",
  leave_chat: "업무용 메신저 대화방에서 나왔습니다",
  no_copy: "업무 자료를 따로 복사하거나 가져가지 않았습니다",
  account: "공업사 앱 계정을 회수(잠금)하는 데 동의합니다",
} as const;

export const LEAVE_PLEDGE_TEXT =
  "본인은 위 사항을 사실대로 확인하며, 퇴직한 뒤에도 재직 중 알게 된 고객 개인정보와 회사의 비밀 정보를 누구에게도 알리거나 쓰지 않겠습니다. 이를 어겨 손해가 생기면 관련 법에 따른 책임을 지겠습니다.";
