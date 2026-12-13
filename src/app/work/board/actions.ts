"use server";
// 작업 보드 칩: 한 번 = 잡기+시작, 한 번 더 = 끝(대표 2026-12-05). 같은 차·작업 여러 파츠를 한 번에, '내 칸 모두 끝'.
import { redirect } from "next/navigation";
import { getDb } from "@/db/runtime";
import { workOrder } from "@/db/schema";
import { withLock } from "@/modules/platform/fresh";
import { UserError } from "@/modules/platform/errors";
import { boardChecks, myStartedCells } from "@/modules/repair/parts-board";
import { finishCells, reopenCells, startCells } from "@/modules/repair/work";
import { processLabel } from "@/modules/repair/work-rules";
import {
  errorUrl,
  noticeUrl,
  requireUser,
  userMessage,
} from "../../_lib/session";

const BACK = "/work";

export async function boardAction(form: FormData) {
  const user = await requireUser();
  const s = (k: string) => String(form.get(k) ?? "").trim();
  const back = s("back").startsWith(BACK) ? s("back") : BACK;
  const woId = s("woId");
  const process = s("process");
  const cells = form.getAll("cells").map(String);
  const intent = s("intent");
  let msg = "";
  try {
    const root = await getDb();
    if (intent === "start") {
      const r = await withLock(root, workOrder, woId, (db) =>
        startCells(db, user, woId, cells),
      );
      msg = `${processLabel(process)} ${r.started}칸 시작`;
      if (r.before.length)
        msg += ` · 차례 알림: ${r.before.join(", ")} 남음(막지 않음)`;
    } else if (intent === "finish") {
      const checks = await boardChecks(root, process);
      const r = await withLock(root, workOrder, woId, (db) =>
        finishCells(db, user, woId, process, cells, {
          checks,
          detail: {},
          note: "",
        }),
      );
      msg = `${processLabel(process)} 끝${r.done ? " · 모든 칸 끝, 최종 검사 대기로" : ""}`;
    } else if (intent === "reopen") {
      // 끝난 칸 길게 눌러 끝 되돌리기(공장장·대표·끝낸 작업자 본인, 대표 2026-12-13). 권한·합격 여부는 reopenCells 가 본다
      const r = await withLock(root, workOrder, woId, (db) => reopenCells(db, user, woId, cells));
      msg = `${r.join(", ")} 끝을 되돌렸습니다(작업 중)`;
    } else if (intent === "finishMine") {
      const groups = await myStartedCells(root, user);
      if (!groups.length)
        throw new UserError("끝낼 내 칸이 없습니다(시작한 칸만 끝냄)");
      let n = 0;
      const fail: string[] = [];
      for (const g of groups) {
        const checks = await boardChecks(root, g.process);
        try {
          await withLock(root, workOrder, g.woId, (db) =>
            finishCells(db, user, g.woId, g.process, g.ids, {
              checks,
              detail: {},
              note: "",
            }),
          );
          n += g.ids.length;
        } catch (e) {
          fail.push(`${processLabel(g.process)}: ${userMessage(e)}`);
        }
      }
      msg = `내 칸 ${n}개 끝${fail.length ? ` · 못 끝냄: ${fail.join(" / ")}` : ""}`;
    }
  } catch (e) {
    redirect(errorUrl(back, userMessage(e)) + (woId ? `#car-${woId}` : ""));
  }
  redirect(noticeUrl(back, msg) + (woId ? `#car-${woId}` : ""));
}
