// 일용근로자 계산 규칙(대표 2026-12-23 '추천대로 진행'). DB 없이 화면·서버·시험이 함께 쓴다.
// - 임금: 일당제 = 일당(정한 시간보다 짧으면 시간 비율), 시급제 = 시급 × 근무 시간. 정한 시간을 넘긴 시간은 연장:
//   설정 '연장근로수당 시간당 금액'(정직원과 같음), 0이면 시간당 임금 × 1.5(5명 미만은 × 1).
// - 일용근로소득 원천징수(소득세법 제47조 ②·제55조·제59조 ③·제86조, 지방세법 제103조의13):
//   (그날 과세 임금 − 근로소득공제 15만 원) × 6% − 산출세액의 55% = 소득세, 1천 원 미만이면 떼지 않음(소액부징수), 지방소득세 = 소득세 × 10%.
//   숫자는 모두 정책값(설정 › 인사 기준)에서 읽는다.
// - 일용근로자는 같은 회사에 3개월 이상 계속 고용되지 않은 사람(소득세법 시행령 제20조). 넘으면 일반 근로자로 바꿀지 알린다.
import { overlap, type Span } from "./punch-rules";

/** 보조 공정(대표 2026-12-23 "탈부착, 판금, 샌딩, 도장 선택"). 값은 공정 칸 이름(탈부착 = 탈거·장착 칸) */
export const DAILY_HELPS = { detach: "탈부착", sheet: "판금", putty: "샌딩", paint: "도장" } as const;
export type DailyHelp = keyof typeof DAILY_HELPS;
export const isDailyHelp = (s: string): s is DailyHelp => s in DAILY_HELPS;
/** 공정 칸 이름 → 보조 공정(탈거·장착 = 탈부착, 조색/도장·조색 = 도장) */
export function helpOfProcess(p: string): DailyHelp | null {
  if (p === "detach" || p === "assemble") return "detach";
  if (p === "sheet") return "sheet";
  if (p === "putty") return "putty";
  if (p === "paint" || p === "color") return "paint";
  return null;
}

export const DAILY_PAY_TYPES = { daily: "일당제", hourly: "시급제" } as const;
export type DailyPayType = keyof typeof DAILY_PAY_TYPES;

const HM = /^([01]\d|2[0-3]):([0-5]\d)$/;
export const hmMin = (t: string | null | undefined) => {
  const m = HM.exec(t ?? "");
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

/** 근무 분(휴게 뺌)과 휴게 분. 끝이 시작보다 빠르면 null */
export function workSpan(start: string, end: string, brks: Span[]) {
  const s = hmMin(start);
  const e = hmMin(end);
  if (s == null || e == null || e <= s) return null;
  const brk = brks.reduce((t, b) => t + overlap({ from: s, to: e }, b), 0);
  return { minutes: e - s - brk, breakMinutes: brk };
}

export type DailyTaxPolicy = {
  /** 근로소득공제(원/일) */
  deduct: number;
  /** 세율 ÷1000 %(6000 = 6%) */
  rate: number;
  /** 근로소득세액공제 ÷1000 %(55000 = 55%) */
  credit: number;
  /** 소액부징수 기준(원 미만이면 떼지 않음) */
  smallSkip: number;
  /** 고용보험 근로자 요율 ÷1000 %(900 = 0.9%) */
  employmentRate: number;
  /** 근로자 몫 보험료를 회사가 냄 */
  insByCompany: boolean;
};

/** 일용근로소득 원천징수: 소득세·지방소득세(원 미만 버림) */
export function dailyIncomeTax(taxable: number, p: Pick<DailyTaxPolicy, "deduct" | "rate" | "credit" | "smallSkip">) {
  const base = Math.max(0, taxable - p.deduct);
  const calc = (base * p.rate) / 100_000;
  const tax = Math.floor(calc - (calc * p.credit) / 100_000);
  if (tax < p.smallSkip) return { incomeTax: 0, localTax: 0 };
  return { incomeTax: tax, localTax: Math.floor(tax / 10) };
}

export type DailyPayInput = {
  payType: DailyPayType;
  payAmount: number;
  /** 그날 근무 분(휴게 뺌) */
  minutes: number;
  /** 정한 근무 분(등록한 기본 시간, 휴게 뺌) */
  schedMinutes: number;
  /** 상시 5명 이상(연장 1.5배) */
  legal5: boolean;
  /** 설정 '연장근로수당 시간당 금액'(0이면 시간당 임금 × 1.5) — 정직원과 같게 */
  otHourPay?: number;
};

/** 그날 임금(10원 아래 버림)과 공제 */
export function dailyPay(i: DailyPayInput, p: DailyTaxPolicy) {
  const sched = Math.max(1, i.schedMinutes);
  const hourly = i.payType === "hourly" ? i.payAmount : (i.payAmount * 60) / sched;
  const normal = Math.min(i.minutes, sched);
  const otMinutes = Math.max(0, i.minutes - sched);
  const floor10 = (n: number) => Math.floor(n / 10) * 10;
  // 일당제: 정한 시간을 다 채우면 일당 그대로, 덜 일했으면 시간 비율
  const basePay = i.payType === "daily" ? (normal >= sched ? i.payAmount : floor10((i.payAmount * normal) / sched)) : floor10((hourly * normal) / 60);
  const otPay = floor10(i.otHourPay && i.otHourPay > 0 ? (i.otHourPay * otMinutes) / 60 : ((hourly * otMinutes) / 60) * (i.legal5 ? 1.5 : 1));
  const gross = basePay + otPay;
  const insEmployment = floor10((gross * p.employmentRate) / 100_000);
  // 회사가 근로자 몫을 내 주면 그 돈도 근로소득(과세)
  const taxable = gross + (p.insByCompany ? insEmployment : 0);
  const { incomeTax, localTax } = dailyIncomeTax(taxable, p);
  const net = gross - (p.insByCompany ? 0 : insEmployment) - incomeTax - localTax;
  return { hourly: Math.round(hourly), basePay, otMinutes, otPay, gross, insEmployment, insByCompany: p.insByCompany, taxable, incomeTax, localTax, net };
}

/** 시간당 임금(일당제는 일당 ÷ 정한 시간) — 최저임금 확인용 */
export const hourlyOf = (payType: DailyPayType, amount: number, schedMinutes: number) => (payType === "hourly" ? amount : schedMinutes > 0 ? Math.floor((amount * 60) / schedMinutes) : 0);

const D = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
export const addMonths = (on: string, n: number) => {
  const [y, m, d] = on.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1 + n, 1));
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, "0")}-${String(Math.min(d, last)).padStart(2, "0")}`;
};

/**
 * 지금 이어지는 고용 기간: 마지막 일한 날에서 거꾸로, 일한 날 사이가 gapDays를 넘지 않는 동안을 한 기간으로 본다.
 * (같은 회사에 '계속 고용'되었는지 — 몇 주 띄엄띄엄 부르는 것도 계속으로 본다. 끊어 보는 날 수는 정책값)
 */
export function currentStretch(dates: string[], gapDays: number) {
  const ds = [...new Set(dates)].sort();
  if (!ds.length) return null;
  let from = ds[ds.length - 1];
  for (let i = ds.length - 2; i >= 0; i--) {
    if ((D(from) - D(ds[i])) / 864e5 > gapDays) break;
    from = ds[i];
  }
  return { from, to: ds[ds.length - 1], days: ds.filter((d) => d >= from).length };
}

/** 그 달 일한 날 수·근무 분 */
export function monthCount(rows: { workDate: string; minutes: number }[], ym: string) {
  const xs = rows.filter((r) => r.workDate.startsWith(ym));
  return { days: xs.length, minutes: xs.reduce((t, r) => t + r.minutes, 0) };
}

/**
 * 주휴수당 확인(근로기준법 제55조, 일용근로자도 같음): 한 주(월~일)에 그 주 영업일을 모두 나오고 주 15시간 이상이면 주휴가 생긴다.
 * 앱은 알리고 금액을 어림한다(그 주 근무 시간 ÷ 40 × 8, 최대 8시간 × 시간당 임금). 지급은 사람이 정한다.
 */
export function weeklyHolidayChecks(rows: { workDate: string; minutes: number; hourly: number }[], isOpen: (iso: string) => boolean) {
  const weeks = new Map<string, typeof rows>();
  for (const r of rows) {
    const t = D(r.workDate);
    const dow = (new Date(t).getUTCDay() + 6) % 7; // 월=0
    const mon = iso(t - dow * 864e5);
    weeks.set(mon, [...(weeks.get(mon) ?? []), r]);
  }
  const out: { week: string; minutes: number; hours: number; amount: number }[] = [];
  for (const [mon, xs] of weeks) {
    const minutes = xs.reduce((t, r) => t + r.minutes, 0);
    if (minutes < 15 * 60) continue;
    const open: string[] = [];
    for (let i = 0; i < 7; i++) {
      const d = iso(D(mon) + i * 864e5);
      if (isOpen(d)) open.push(d);
    }
    const worked = new Set(xs.map((r) => r.workDate));
    if (!open.length || !open.every((d) => worked.has(d))) continue;
    const hours = Math.min(8, (minutes / 60 / 40) * 8);
    const hourly = Math.max(...xs.map((r) => r.hourly));
    out.push({ week: mon, minutes, hours: Math.round(hours * 10) / 10, amount: Math.floor((hours * hourly) / 10) * 10 });
  }
  return out.sort((a, b) => a.week.localeCompare(b.week));
}

/** 하루 근무를 공정별 보조 시간으로 나눔: 하나면 전부, 여럿이면 그날 정직원 공정 칸 시간 비율(없으면 똑같이) */
export function splitHelp(minutes: number, helps: string[], staffByHelp: Partial<Record<DailyHelp, number>>): Map<DailyHelp, number> {
  const hs = [...new Set(helps.filter(isDailyHelp))];
  const out = new Map<DailyHelp, number>();
  if (!hs.length || minutes <= 0) return out;
  const w = hs.map((h) => Math.max(0, staffByHelp[h] ?? 0));
  const tot = w.reduce((a, b) => a + b, 0);
  hs.forEach((h, i) => out.set(h, tot > 0 ? (minutes * w[i]) / tot : minutes / hs.length));
  return out;
}

/** 날짜 범위(같은 시간으로 며칠) — 끝이 시작보다 앞서면 빈 목록, 최대 31일 */
export function dateRange(from: string, to: string) {
  const out: string[] = [];
  for (let t = D(from); t <= D(to) && out.length < 31; t += 864e5) out.push(iso(t));
  return out;
}

/** 주민등록번호 모양(13자리, 하이픈 있어도 됨) */
export const RRN = /^\d{6}-?[1-8]\d{6}$/;
export const fmtRrn = (s: string) => {
  const d = s.replace(/[^\d]/g, "");
  return d.length === 13 ? `${d.slice(0, 6)}-${d.slice(6)}` : s.trim();
};
/** 화면에 보일 때: 앞 6자리와 뒤 첫 자리만 */
export const maskRrn = (s: string) => {
  const d = s.replace(/[^\d]/g, "");
  return d.length === 13 ? `${d.slice(0, 6)}-${d[6]}******` : s ? "******" : "";
};

/**
 * 일용근로자 꼭 할 일(대표 2026-12-23 "선택사항과 반드시 필요한 것을 구분하라").
 * must = 언제나 법으로 해야 함, if = 해당하면 해야 함, opt = 회사 편의.
 * state: done 끝남 · todo 할 일 · late 늦음 · each 할 때마다 · na 해당 없음
 */
export type MustLevel = "must" | "if" | "opt";
export type MustState = "done" | "todo" | "late" | "each" | "na";
export type DailyMust = { key: string; level: MustLevel; title: string; when: string; law: string; /** 어기면 받는 불이익(법정 상한) */ penalty: string; state: MustState; detail: string };

/** 등록 화면에 보여 줄 목록(사람 없이) */
export const DAILY_MUSTS: Omit<DailyMust, "state" | "detail">[] = [
  { key: "contract", level: "must", title: "근로계약서 써서 한 부 주기", when: "일하기 전", law: "근로기준법 제17조(하루만 일해도)", penalty: "500만 원 이하 벌금(형사처벌, 근로기준법 제114조)" },
  { key: "slip", level: "must", title: "임금명세서 주기", when: "일당 줄 때마다", law: "근로기준법 제48조 제2항", penalty: "500만 원 이하 과태료(근로기준법 제116조)" },
  { key: "tax", level: "must", title: "소득세 떼고 원천세 신고·납부", when: "다음 달 10일까지", law: "소득세법 제128조(세금이 1,000원 미만이라 안 뗀 날도 신고에 넣음)", penalty: "안 낸 세금 × 3% + 하루 0.022%(고지 전까지 합쳐 10% 한도, 국세기본법 제47조의5)" },
  { key: "report", level: "must", title: "근로내용확인신고(고용·산재)", when: "다음 달 15일까지", law: "고용보험법 시행령 제7조(국세청 칸까지 채우면 일용근로소득 지급명세서 갈음)", penalty: "안 하면 1명당 3만 원 과태료(합쳐 100만 원 한도), 거짓 신고는 1명당 5만~10만 원(고용보험법 제118조, 시행령 별표 3). 국세청 칸을 안 채우면 지급명세서 미제출 가산세 지급액의 0.25%(1개월 안에 내면 0.125%)" },
  { key: "ins", level: "if", title: "국민연금·건강보험 가입", when: "1개월 넘게 이어서 월 8일 이상 등", law: "국민연금법·국민건강보험법(일용 가입 기준)", penalty: "국민연금 신고 안 함 과태료 50만 원 이하(1차 17만 원). 건강보험은 취득 신고만 안 한 데 대한 과태료 조문은 없음. 두 보험 모두 빠진 보험료를 최대 3년 거슬러 회사·근로자 몫까지 내고 연체금" },
  { key: "regular", level: "if", title: "일반 근로자로 바꾸기", when: "3개월 넘게 이어서 쓰면", law: "소득세법 시행령 제20조", penalty: "일용 세율로 뗀 세금이 모자라 원천징수 가산세, 4대 보험 가입 누락" },
  { key: "stay", level: "if", title: "외국인 체류자격(취업 가능) 확인", when: "외국인이면 일하기 전", law: "출입국관리법 제18조", penalty: "3년 이하 징역 또는 3천만 원 이하 벌금(출입국관리법 제94조)" },
  { key: "roster", level: "if", title: "근로자 명부(주소 등) 갖추기", when: "30일 넘게 이어서 쓰면", law: "근로기준법 제41조, 시행령 제21조(30일 미만 일용은 안 써도 됨)", penalty: "500만 원 이하 과태료(근로기준법 제116조)" },
  { key: "id", level: "opt", title: "신분증 보고 주민등록번호 맞는지 확인", when: "처음 등록할 때", law: "법정 의무 아님(신고 틀림 막기)", penalty: "없음" },
  { key: "bank", level: "opt", title: "입금 계좌·주소·메모", when: "필요할 때", law: "법정 의무 아님", penalty: "없음" },
];

export type MustPolicy = { gapDays: number; regularMonths: number; insDays: number; insHours: number; pensionPay: number };

/** 한 사람의 꼭 할 일 상태 */
export function dailyMusts(
  w: { contractSignedOn: string | null; foreigner: boolean; stayCheckedOn: string | null; address: string },
  works: { workDate: string; minutes: number; gross: number }[],
  p: MustPolicy,
  today: string,
): DailyMust[] {
  const st = currentStretch(
    works.map((r) => r.workDate),
    p.gapDays,
  );
  const live = !!st && st.to >= iso(D(today) - p.gapDays * 864e5);
  const worked = works.length > 0;
  const prevYm = addMonths(`${today.slice(0, 7)}-01`, -1).slice(0, 7);
  const prevWorked = works.some((r) => r.workDate.startsWith(prevYm));
  const day = Number(today.slice(8));
  const out: DailyMust[] = [];
  for (const m of DAILY_MUSTS) {
    let state: MustState = "na";
    let detail = "";
    switch (m.key) {
      case "contract":
        state = w.contractSignedOn ? "done" : worked ? "late" : "todo";
        detail = w.contractSignedOn ? `${w.contractSignedOn} 서명 받음` : worked ? "일한 날이 있는데 서명 받은 날이 없습니다" : "첫 근무 전에 인쇄해 서명 받습니다";
        break;
      case "slip":
        state = "each";
        detail = "일당을 주면 아래 '임금명세서 인쇄'로 그날(또는 그달) 명세서를 줍니다";
        break;
      case "tax":
      case "report": {
        const due = m.key === "tax" ? 10 : 15;
        state = prevWorked && day <= due ? (day >= due - 3 ? "late" : "todo") : "each";
        detail = prevWorked && day <= due ? `${prevYm} 일한 분을 ${today.slice(0, 7)}-${String(due).padStart(2, "0")}까지` : "일한 달의 다음 달에 합니다(신고 자료 화면)";
        break;
      }
      case "ins": {
        if (st && live && addMonths(st.from, 1) <= st.to) {
          for (const ym of [prevYm, today.slice(0, 7)]) {
            const xs = works.filter((r) => r.workDate.startsWith(ym));
            const mins = xs.reduce((t, r) => t + r.minutes, 0);
            const pay = xs.reduce((t, r) => t + r.gross, 0);
            if (xs.length >= p.insDays || mins >= p.insHours * 60 || (p.pensionPay > 0 && pay >= p.pensionPay)) {
              state = "todo";
              detail = `${ym} ${xs.length}일·${Math.round(mins / 60)}시간·${pay.toLocaleString("ko-KR")}원 — 가입 대상인지 확인해 사업장 가입 신고`;
              break;
            }
          }
        }
        if (state === "na") detail = "지금은 기준에 안 닿음";
        break;
      }
      case "regular": {
        if (st && live) {
          const limit = addMonths(st.from, p.regularMonths);
          state = today >= limit ? "late" : today >= iso(D(limit) - 14 * 864e5) ? "todo" : "na";
          detail = `${st.from}부터 이어서 일함, 한도 ${limit}`;
        } else detail = "이어서 일하는 기간 없음";
        break;
      }
      case "stay":
        state = !w.foreigner ? "na" : w.stayCheckedOn ? "done" : worked ? "late" : "todo";
        detail = !w.foreigner ? "외국인 아님" : w.stayCheckedOn ? `${w.stayCheckedOn} 확인함` : "외국인등록증으로 일할 수 있는 체류자격인지 확인합니다";
        break;
      case "roster": {
        const long = !!st && live && (D(st.to) - D(st.from)) / 864e5 >= 30;
        state = !long ? "na" : w.address ? "done" : "todo";
        detail = !long ? "30일 미만" : w.address ? "등록 내용이 명부를 겸함" : "주소를 채워 명부를 갖춥니다";
        break;
      }
      default:
        state = "na";
        detail = "";
    }
    out.push({ ...m, state, detail });
  }
  return out;
}

/** 회사 몫 고용보험(실업급여 + 고용안정·직업능력개발)·산재보험: 임금 × 설정 요율(10원 아래 버림) */
export function employerIns(gross: number, pol: { "ins.employment_employer_rate": number; "ins.accident_rate": number }) {
  const f = (r: number) => Math.floor((gross * r) / 100_000 / 10) * 10;
  return f(pol["ins.employment_employer_rate"]) + f(pol["ins.accident_rate"]);
}
