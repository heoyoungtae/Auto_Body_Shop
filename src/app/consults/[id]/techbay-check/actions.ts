"use server";
import { redirect } from "next/navigation";
import { getDb } from "@/db/runtime";
import { rolesFor } from "@/modules/auth/permissions";
import { confirmTechbayCheck } from "@/modules/partner/techbay-check";
import { isOurMethod, type LineDecision, type OurMethod } from "@/modules/partner/techbay-items";
import { startRepair } from "@/modules/repair/service";
import { reworkFromForm } from "@/modules/repair/rework-rules";
import { fastText, runTechbayFast, techbayFastOn } from "@/modules/repair/techbay-fast";
import { PortalError, receptionSyncText, refreshTechbayOrder, syncTechbayReception } from "@/modules/partner/service";
import { errorUrl, noticeUrl, requireUser, userMessage } from "../../../_lib/session";

const STAFF = rolesFor("repair.write");

/** 테크베이 작업 내용 확인 마치기 → 바로 입고(수리 건 열기) */
export async function techbayCheckAction(form: FormData) {
  const user = await requireUser([...STAFF]);
  const consultId = String(form.get("consultId") ?? "");
  const back = `/consults/${consultId}/techbay-check`;
  const n = Number(form.get("lines") ?? 0);
  const decisions: Record<number, LineDecision> = {};
  const remember: number[] = [];
  for (let no = 1; no <= Math.min(n, 200); no++) {
    decisions[no] = {
      read: String(form.get(`d${no}_read`) ?? "").slice(0, 300),
      skip: form.get(`d${no}_skip`) === "1",
      asPartial: form.get(`d${no}_partial`) === "1",
      ...(isOurMethod(form.get(`d${no}_method`)) ? { method: form.get(`d${no}_method`) as OurMethod } : {}),
    };
    if (form.get(`d${no}_remember`) === "1") remember.push(no);
  }
  const db = await getDb();
  let msg = "";
  let roId = "";
  let to = "";
  try {
    // 확인하는 사이 테크베이에서 작업 항목이 바뀌었으면 최종본으로 고치고 다시 확인(대표 결정 2026-12-02)
    const fr = await refreshTechbayOrder(db, user, consultId);
    if (fr && "changed" in fr && fr.changed && fr.what.includes("작업 항목")) throw new PortalError("테크베이 주문의 작업 항목이 바뀌어 최종본으로 고쳤습니다. 바뀐 줄을 다시 확인한 뒤 입고하세요");
    const rw = reworkFromForm(form);
    const r = await confirmTechbayCheck(db, user, consultId, decisions, remember, undefined, rw.mode && rw.mode !== "none" ? rw : null);
    const ro = await startRepair(db, user.id, consultId);
    roId = ro.id;
    // 상품화접수에서 불러온 주문이면 그쪽 앱에도 입고완료(실패해도 입고는 그대로)
    const sync = ro.created ? receptionSyncText(await syncTechbayReception(db, user, { consultationId: consultId })) : "";
    msg = `작업 항목 ${r.total}줄을 확인했습니다(손상 부위 ${r.damage} + 기타 요구 ${r.other}). 입고 도면에 수리할 곳을 찍어 두었습니다${r.learned ? `. 고쳐 적은 말 ${r.learned}개는 다음 주문부터 바로 알아듣습니다` : ""}${rw.mode === "all" || rw.mode === "part" ? ". 보증 재작업으로 받았습니다(견적 줄 0원·불만 처리부 접수)" : ""}. 차를 한 바퀴 돌며 점검하세요${sync}`;
    // 간소화 '테크베이 주문 한 번에 견적'(대표 2026-12-03, 설정에서 켰을 때만): 점검·진단 확인·견적까지 이어 하고 견적 화면으로
    if (ro.created && (await techbayFastOn(db))) {
      // 확인 화면에서 적은 계기판 주행거리(차량 기록·주문에 없을 때만 칸이 나옴)
      const km = Number(String(form.get("mileage") ?? "").replace(/[^\d]/g, "")) || null;
      const f = await runTechbayFast(db, user, ro.id, undefined, { mileage: km && km <= 2_000_000 ? km : null });
      msg = `작업 항목 ${r.total}줄을 확인했습니다. ${fastText(f)}${sync}`;
      to = f.estimateId ? `/repairs/${ro.id}/estimate/${f.estimateId}` : f.stop === "diag" ? `/repairs/${ro.id}#diagnosis` : "";
    }
  } catch (e) {
    redirect(errorUrl(back, userMessage(e)));
  }
  redirect(noticeUrl(to || `/repairs/${roId}`, msg));
}
