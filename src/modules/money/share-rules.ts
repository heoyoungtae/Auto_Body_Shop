// 거래명세서·청구서 단톡방 올리기(대표 2026-12-09): 공유 아이콘 하나로 그림을 만들어 보내고, '보냈음'을 누를 때만 '업체에 줌'을 찍는다.
// 알림 설정은 설정 › 테크베이 › 단톡방 올리기(app_config 'techbay.share'). 이 파일은 DB 없이 쓰는 규칙만.
import type { Role } from "@/modules/auth/roles";

export type ShareConfig = {
  /** 영업일 아침 '어제 거래명세서 올리기' 알림 */
  tradeOn: boolean;
  tradeAt: string;
  /** 청구서 발행할 날(청구 기간 끝 다음 첫 영업일) '청구서 발행하고 올리기' 알림 */
  billOn: boolean;
  billAt: string;
  /** 받는 역할 */
  roles: Role[];
  /** 아직 안 준 거래명세서를 모으는 기간(일) */
  days: number;
};

export const SHARE_DEFAULT: ShareConfig = { tradeOn: true, tradeAt: "08:30", billOn: true, billAt: "08:30", roles: ["owner"], days: 14 };

/** 받을 수 있는 역할(거래명세서를 보는 사람) */
export const SHARE_ROLES: { v: Role; label: string }[] = [
  { v: "owner", label: "대표" },
  { v: "accounting", label: "회계 담당" },
  { v: "plant_manager", label: "공장장" },
  { v: "advisor", label: "상담원" },
];

const HM = /^([01]\d|2[0-3]):[0-5]\d$/;

export function cleanShareConfig(raw: unknown): ShareConfig {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const at = (v: unknown, d: string) => (typeof v === "string" && HM.test(v) ? v : d);
  const roles = Array.isArray(o.roles) ? (o.roles.filter((r) => SHARE_ROLES.some((x) => x.v === r)) as Role[]) : SHARE_DEFAULT.roles;
  const days = Number(o.days);
  return {
    tradeOn: typeof o.tradeOn === "boolean" ? o.tradeOn : SHARE_DEFAULT.tradeOn,
    tradeAt: at(o.tradeAt, SHARE_DEFAULT.tradeAt),
    billOn: typeof o.billOn === "boolean" ? o.billOn : SHARE_DEFAULT.billOn,
    billAt: at(o.billAt, SHARE_DEFAULT.billAt),
    roles: [...new Set(roles)],
    days: Number.isInteger(days) && days >= 1 && days <= 60 ? days : SHARE_DEFAULT.days,
  };
}

/** 서울 시각 HH:MM */
export function seoulHm(now: Date) {
  const t = new Date(now.getTime() + 9 * 3600_000);
  return `${String(t.getUTCHours()).padStart(2, "0")}:${String(t.getUTCMinutes()).padStart(2, "0")}`;
}

/** 알림 보낼 때가 됐는가: 영업일이고 정한 시각이 지났으면 */
export const dueNow = (hm: string, at: string, open: boolean) => open && hm >= at;

/** 날짜 'YYYY-MM-DD' → '12-09(화)' */
export function dayLabel(iso: string) {
  const w = "일월화수목금토"[new Date(`${iso}T00:00:00Z`).getUTCDay()];
  return `${iso.slice(5)}(${w})`;
}
