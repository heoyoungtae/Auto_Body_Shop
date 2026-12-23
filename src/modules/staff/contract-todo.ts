// 기간제 근로자 계약 끝·2년 알림(대표 2026-12-23 '추천대로 진행'): 대표·회계 할 일.
// - 계약 끝나는 날(근로자 명부)이 설정 '기간제 계약 끝나기 전 알림' 일수 안이면: 갱신 계약서를 쓰거나 퇴직 처리.
// - 상시 5명 이상이면 기간제로 2년이 되기 전 같은 일수 앞에: 2년을 넘으면 기간의 정함이 없는 근로자로 본다(기간제법 제4조).
//   계약을 이어 가려면 명부의 계약 형태를 '기간의 정함 없음(정규)'으로 바꾸고 새 근로계약서를 쓴다(바꾼 기록은 명부 이력에 남음).
import { and, eq, isNull } from "drizzle-orm";
import type { Db } from "@/db/client";
import { appUser, staffProfile } from "@/db/schema";
import { can } from "@/modules/auth/permissions";
import type { Role } from "@/modules/auth/roles";
import { loadPolicy } from "@/modules/platform/policy";
import { addDays } from "@/modules/platform/time";
import { addMonths } from "./daily-rules";
import { isLegal5 } from "./headcount";

type Actor = { id: string; roles: Role[] };
type Todo = { key: string; when: "late" | "today" | "soon"; what: string; detail?: string; href: string; action: string };

/** 계약 끝·2년 할 일(DB 없이 계산, 시험용) */
export function contractEndTodos(rows: { userId: string; name: string; hiredOn: string | null; contractEnd: string | null }[], today: string, noticeDays: number, legal5: boolean): Todo[] {
  const out: Todo[] = [];
  const soon = addDays(today, noticeDays);
  for (const r of rows) {
    if (r.contractEnd && r.contractEnd <= soon)
      out.push({
        key: `fixed-end-${r.userId}-${r.contractEnd}`,
        when: r.contractEnd < today ? "late" : r.contractEnd <= addDays(today, 7) ? "today" : "soon",
        what: `${r.name} 기간제 계약 ${r.contractEnd < today ? "끝남" : "끝나는 날"} ${r.contractEnd}`,
        detail: r.contractEnd < today ? "계약이 끝났는데 명부에 퇴직일이 없습니다. 계속 일하면 갱신 계약서를 쓰고, 그만두면 퇴직 처리합니다" : "계속 쓰면 갱신 근로계약서를 쓰고(이전 계약서를 불러옴), 그만두면 퇴직 처리합니다",
        href: `/staff/${r.userId}`,
        action: "열기",
      });
    if (legal5 && r.hiredOn) {
      const two = addMonths(r.hiredOn, 24);
      if (two <= soon && (!r.contractEnd || r.contractEnd >= two))
        out.push({
          key: `fixed-2y-${r.userId}-${two}`,
          when: two <= today ? "late" : "soon",
          what: `${r.name} 기간제 2년 ${two <= today ? "넘음" : "다가옴"}(${two})`,
          detail: "기간제로 2년을 넘겨 쓰면 기간의 정함이 없는 근로자로 봅니다(기간제법 제4조). 계속 쓰면 명부 계약 형태를 정규로 바꾸고 새 계약서를 씁니다",
          href: `/staff/${r.userId}`,
          action: "열기",
        });
    }
  }
  return out;
}

export async function contractTodos(db: Db, actor: Actor, today: string): Promise<Todo[]> {
  if (!can(actor, "staff.roster")) return [];
  const rows = await db
    .select({ userId: staffProfile.userId, name: appUser.name, hiredOn: staffProfile.hiredOn, contractEnd: staffProfile.contractEnd })
    .from(staffProfile)
    .innerJoin(appUser, eq(appUser.id, staffProfile.userId))
    .where(and(eq(staffProfile.contractKind, "fixed"), isNull(staffProfile.leftOn)));
  if (!rows.length) return [];
  const pol = await loadPolicy(db, today);
  return contractEndTodos(rows, today, pol["hr.contract_end_notice_days"], await isLegal5(db, today));
}
