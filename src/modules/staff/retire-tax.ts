// 퇴직소득세 계산(DB 없음, 화면·인쇄·급여 원천세 자료·시험이 같이 쓴다).
// 순서(소득세법 제48조·제55조②, 별지 제24호서식(2) 과세표준·세액 계산 칸과 같은 순서):
//   1 근속연수 = 근속월수(1개월 미만은 1개월) ÷ 12, 1년 미만은 1년
//   2 근속연수공제(근속연수 구간표). 퇴직소득이 공제보다 적으면 퇴직소득만큼만
//   3 환산급여 = (퇴직소득 − 근속연수공제) × 12 ÷ 근속연수
//   4 환산급여공제(환산급여 구간표) → 과세표준 = 환산급여 − 환산급여공제
//   5 환산산출세액 = 과세표준 × 기본세율 → 퇴직소득 산출세액 = 환산산출세액 ÷ 12 × 근속연수
//   6 지방소득세 = 소득세의 10%. 둘 다 10원 미만 버림
//   7 연금계좌(IRP)로 옮기면 원천징수하지 않고 이연퇴직소득세로 적는다
import { basicTax } from "./income-tax";

/** 근속연수공제: [근속연수 상한, 앞 구간까지 공제액, 1년당 더함] */
export const SERVICE_DEDUCTION: [number, number, number][] = [
  [5, 0, 1_000_000],
  [10, 5_000_000, 2_000_000],
  [20, 15_000_000, 2_500_000],
  [Infinity, 40_000_000, 3_000_000],
];
/** 환산급여공제: [환산급여 상한, 앞 구간까지 공제액, 넘는 금액에 곱할 비율] */
export const CONVERTED_DEDUCTION: [number, number, number][] = [
  [8_000_000, 0, 1],
  [70_000_000, 8_000_000, 0.6],
  [100_000_000, 45_200_000, 0.55],
  [300_000_000, 61_700_000, 0.45],
  [Infinity, 151_700_000, 0.35],
];
/** 지방소득세 = 소득세의 10% */
export const LOCAL_RATE = 0.1;

const floor10 = (n: number) => Math.floor(n / 10) * 10;

/** 근속월수(입사일~퇴사일, 1개월 미만 끝수는 1개월)와 근속연수(12개월 미만 끝수는 1년) */
export function serviceSpan(hiredOn: string, leftOn: string) {
  const [y1, m1, d1] = hiredOn.split("-").map(Number);
  // 퇴사일 다음 날을 끝으로 세면 '입사일과 같은 날짜'에 꼭 채운 달이 된다(3-2 입사 → 4-1 퇴사 = 1개월)
  const e = new Date(Date.parse(`${leftOn}T00:00:00Z`) + 864e5);
  const [y2, m2, d2] = [e.getUTCFullYear(), e.getUTCMonth() + 1, e.getUTCDate()];
  const full = (y2 - y1) * 12 + (m2 - m1) - (d2 < d1 ? 1 : 0);
  const m = Math.max(1, full + (d2 !== d1 ? 1 : 0));
  return { months: m, years: Math.max(1, Math.ceil(m / 12)) };
}

export function serviceDeduction(years: number) {
  let prev = 0;
  for (const [cap, base, per] of SERVICE_DEDUCTION) {
    if (years <= cap) return base + per * (years - prev);
    prev = cap;
  }
  return 0;
}

export function convertedDeduction(conv: number) {
  let prev = 0;
  for (const [cap, base, r] of CONVERTED_DEDUCTION) {
    if (conv <= cap) return Math.floor(base + (conv - prev) * r);
    prev = cap;
  }
  return 0;
}

export type RetireTax = {
  amount: number;
  months: number;
  years: number;
  serviceDeduct: number;
  converted: number;
  convertedDeduct: number;
  base: number;
  convertedTax: number;
  /** 퇴직소득 산출세액(소득세) */
  tax: number;
  local: number;
  irp: boolean;
  /** 이번에 떼는 세금(IRP면 0) */
  withheld: number;
  withheldLocal: number;
  /** 실지급액(IRP면 연금계좌로 들어가는 금액) */
  net: number;
};

export function retirementTax(i: { amount: number; hiredOn: string; leftOn: string; irp?: boolean }): RetireTax {
  const amount = Math.max(0, Math.floor(i.amount));
  const { months, years } = serviceSpan(i.hiredOn, i.leftOn);
  const serviceDeduct = Math.min(amount, serviceDeduction(years));
  const converted = Math.floor(((amount - serviceDeduct) * 12) / years);
  const convertedDeduct = Math.min(converted, convertedDeduction(converted));
  const base = Math.max(0, converted - convertedDeduct);
  const convertedTax = Math.floor(basicTax(base));
  const tax = floor10((convertedTax / 12) * years);
  const local = floor10(tax * LOCAL_RATE);
  const irp = !!i.irp;
  const withheld = irp ? 0 : tax;
  const withheldLocal = irp ? 0 : local;
  return { amount, months, years, serviceDeduct, converted, convertedDeduct, base, convertedTax, tax, local, irp, withheld, withheldLocal, net: amount - withheld - withheldLocal };
}

const won = (n: number) => `${n.toLocaleString("ko-KR")}원`;

/** ? 도움말에 보일 계산 과정 줄(이 사람 숫자) */
export function retireTaxLines(t: RetireTax): { label: string; value: string }[] {
  return [
    { label: "퇴직소득(퇴직금)", value: won(t.amount) },
    { label: "근속", value: `${t.months}개월 → 근속연수 ${t.years}년` },
    { label: "① 근속연수공제", value: won(t.serviceDeduct) },
    { label: "② 환산급여 (퇴직소득 − ①) × 12 ÷ 근속연수", value: won(t.converted) },
    { label: "③ 환산급여공제", value: won(t.convertedDeduct) },
    { label: "④ 과세표준 ② − ③", value: won(t.base) },
    { label: "⑤ 환산산출세액 ④ × 기본세율", value: won(t.convertedTax) },
    { label: "⑥ 퇴직소득세 ⑤ ÷ 12 × 근속연수", value: won(t.tax) },
    { label: "⑦ 지방소득세 ⑥ × 10%", value: won(t.local) },
    ...(t.irp
      ? [
          { label: "IRP로 옮김: 이번에 떼는 세금", value: "0원" },
          { label: "이연퇴직소득세(연금 외로 찾을 때 냄)", value: won(t.tax) },
        ]
      : []),
    { label: t.irp ? "연금계좌로 들어갈 금액" : "실지급액 퇴직금 − ⑥ − ⑦", value: won(t.net) },
  ];
}
