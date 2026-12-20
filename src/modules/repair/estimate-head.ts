// 견적 머리 칸의 값이 어디서 왔는지(출처 딱지)와, 견적을 만든 뒤 관제에서 들어온 값이 견적과 다른지(대표 2026-12-10).
// 견적은 만들 때 한 번만 차량 정보(관제가 채움)를 읽는다. 관제 값은 입고완료 뒤 10~100분이 지나야 들어오므로
// 그 전에 만든 견적은 짐작 값으로 남는다 → 자동으로 바꾸지 않고 알리고, 한 번에 다시 계산하게 한다.
import { and, asc, eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { auditLog } from "@/db/schema";
import { COATS, COLOR_KINDS, gradeOf, isColorKind } from "@/modules/customer/paint-info";
import { PAINT_GRADES, type PaintGrade } from "./labor";
import { ORIGINS, isOrigin, originOf, type Origin } from "./partner-rate-rules";
import { josa } from "@/modules/platform/josa";

export type SrcKind = "rsc" | "vehicle" | "ro" | "guess" | "manual";
export type Src = { kind: SrcKind; title: string };

type Veh = {
  maker: string | null;
  colorCode: string | null;
  colorName: string | null;
  coat: number | null;
  colorKind: string | null;
  origin: string | null;
  /** 이은 차종 표 줄의 국산·수입(설정 › 차종) */
  modelOrigin?: string | null;
  options: string[] | null;
};
type Est = { paintGrade: string; origin: string | null; rateCustomerId: string | null; createdAt: Date };
/** 관제 채우기 기록(감사 로그 rsc.fill): 언제, 어떤 칸 */
export type RscFill = { at: Date; keys: string[] };

const COLOR_KEYS = ["colorCode", "colorName", "coat", "colorKind"];
const PAINT_KEYS = ["coat", "colorKind", "options", "colorName"];

export type HeadInfo = {
  /** 색 한 줄(코드·이름·코트). 없으면 null */
  color: string | null;
  colorSrc: Src | null;
  gradeSrc: Src;
  originSrc: Src | null;
  /** 견적을 만든 뒤 관제에서 들어와 견적과 다른 값 → 바꿀 값 */
  stale: { origin?: Origin; paintGrade?: PaintGrade };
};

export function headInfoOf(e: Est, v: Veh, fills: RscFill[]): HeadInfo {
  const fromRsc = (keys: string[]) => fills.some((f) => f.keys.some((k) => keys.includes(k)));
  // 색 글은 코드·이름만(코트·색 종류는 도장 등급에 들어 있어 두 번 보이지 않는다, 대표 2026-12-10)
  // 색 글 = 코드·이름·코트(코트는 늘 보임, 대표 2026-12-10 "코트 빼지 마라"). 색 종류는 도장 등급에 있어 뺀다
  const name = [v.colorCode, v.colorName].filter(Boolean).join(" ");
  const color = [name, v.coat ? COATS[String(v.coat) as keyof typeof COATS] : null].filter(Boolean).join(" · ");
  const paintWhy = [v.coat ? COATS[String(v.coat) as keyof typeof COATS] : null, isColorKind(v.colorKind) ? COLOR_KINDS[v.colorKind] : null].filter(Boolean).join(" · ");
  const colorSrc: Src | null = color
    ? fromRsc(COLOR_KEYS)
      ? { kind: "rsc", title: "관제 차량정보에서 채움. 고치려면 수리 건의 차량 칸에서" }
      : { kind: "vehicle", title: "차량 정보에서 불러옴. 고치려면 수리 건의 차량 칸에서" }
    : null;
  const opts = v.options ?? [];
  const hasPaint = !!(v.coat || v.colorKind || opts.includes("paint3"));
  const expect = gradeOf({ ...v, options: opts });
  // 견적을 만든 뒤 들어온 관제 값만 본다(그 전 값은 견적을 만들 때 이미 썼다)
  const later = fills.filter((f) => f.at > e.createdAt);
  const laterHas = (keys: string[]) => later.some((f) => f.keys.some((k) => keys.includes(k)));
  const stale: HeadInfo["stale"] = {};
  if (e.rateCustomerId && laterHas(["origin"]) && isOrigin(v.origin) && v.origin !== e.origin) stale.origin = v.origin;
  if (laterHas(PAINT_KEYS) && hasPaint && expect !== e.paintGrade) stale.paintGrade = expect;
  const gradeSrc: Src = stale.paintGrade
    ? { kind: "guess", title: "견적을 만들 때 차량 색 정보가 없어 모를 때 쓰는 값(메탈릭)으로 정함" }
    : e.paintGrade !== expect
      ? { kind: "manual", title: "사람이 고른 값(차량 색 정보로 정해지는 값과 다름)" }
      : hasPaint
        ? fromRsc(PAINT_KEYS)
          ? { kind: "rsc", title: `관제 색 정보(${paintWhy || "색 이름"})로 정함` }
          : { kind: "vehicle", title: `차량 색 정보(${paintWhy || "색 이름"})로 정함` }
        : { kind: "guess", title: "차량 색 정보가 없어 모를 때 쓰는 값(메탈릭). 색상 코드·도어 라벨을 보고 확인해 주세요" };
  let originSrc: Src | null = null;
  if (e.rateCustomerId) {
    const guess = originOf(v.maker);
    originSrc = stale.origin
      ? { kind: "guess", title: guess ? `견적을 만들 때 제조사 ${v.maker}${josa(v.maker, "으로")} 짐작` : "견적을 만들 때 국산으로 짐작" }
      : isOrigin(v.origin) && v.origin === e.origin
        ? fromRsc(["origin"])
          ? { kind: "rsc", title: "관제 차량정보에서 채움" }
          : { kind: "vehicle", title: "차량 정보에서 불러옴" }
        : !isOrigin(v.origin) && isOrigin(v.modelOrigin) && v.modelOrigin === e.origin
          ? { kind: "vehicle", title: "차종 표(설정 › 차종)의 국산·수입" }
          : !isOrigin(v.origin) && !isOrigin(v.modelOrigin) && (guess ?? "dom") === e.origin
          ? { kind: "guess", title: guess ? `제조사 ${v.maker}${josa(v.maker, "으로")} 짐작` : "제조사를 몰라 국산으로 짐작. 확인해 주세요" }
          : { kind: "manual", title: "사람이 고른 값" };
  }
  return { color: color || null, colorSrc, gradeSrc, originSrc, stale };
}

/** 띠 글: "관제에서 수입·솔리드가 들어왔습니다(이 견적은 국산·메탈릭)" */
export function staleText(e: Est, s: HeadInfo["stale"]) {
  const now: string[] = [];
  const was: string[] = [];
  if (s.origin) {
    now.push(ORIGINS[s.origin]);
    was.push(isOrigin(e.origin) ? ORIGINS[e.origin] : "국산");
  }
  if (s.paintGrade) {
    now.push(PAINT_GRADES[s.paintGrade]);
    was.push(PAINT_GRADES[e.paintGrade as PaintGrade] ?? e.paintGrade);
  }
  return now.length ? { now: now.join("·"), was: was.join("·") } : null;
}

/** 이 차의 관제 채우기 기록 */
export async function rscFillsOf(db: Db, plateNo: string): Promise<RscFill[]> {
  const rows = await db
    .select({ at: auditLog.at, after: auditLog.after })
    .from(auditLog)
    .where(and(eq(auditLog.action, "rsc.fill"), eq(auditLog.entityType, "vehicle"), eq(auditLog.entityId, plateNo)))
    .orderBy(asc(auditLog.at));
  return rows.map((r) => ({ at: r.at, keys: Object.keys((r.after as Record<string, unknown> | null) ?? {}) }));
}
