import { redirect } from "next/navigation";
import type { Db } from "@/db/client";
import { estimateGone } from "@/modules/repair/estimate";
import { noticeUrl } from "../../../../_lib/session";
import { josa } from "@/modules/platform/josa";

/**
 * 지워진 견적 주소면 오류 대신 그 수리 건의 지금 견적으로 넘긴다(대표 2026-12-16 '없는 견적입니다' 급함 알림).
 * 바꾼 것 없는 변경 견적이 저절로 지워지거나 '고치기 취소'로 지워진 뒤, 열려 있던 화면이 다시 읽거나(실시간 반영)
 * 뒤로 가기·새로 고침으로 같은 주소를 열 때 생긴다. tail은 같은 하위 화면(/print 등)으로 가기 위한 뒤 주소
 */
export async function redirectIfGone(db: Db, roId: string, eid: string, tail = "") {
  const g = await estimateGone(db, roId, eid);
  if (!g) return;
  redirect(
    noticeUrl(
      g.to ? `/repairs/${roId}/estimate/${g.to.id}${tail}` : `/repairs/${roId}`,
      g.to ? `보던 견적은 지워졌습니다(바꾼 것 없는 변경 견적이거나 고치기 취소). 지금 견적 ${g.to.docNo}${josa(g.to.docNo, "을")} 엽니다` : "보던 견적은 지워졌습니다. 수리 건 화면을 엽니다",
    ),
  );
}
