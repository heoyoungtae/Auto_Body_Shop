import Link from "@/app/_link";
import { getDb } from "@/db/runtime";
import { can } from "@/modules/auth/permissions";
import { ROLE_LABEL } from "@/modules/auth/roles";
import { FLOOR_ALERT_ROLES } from "@/modules/dashboard/floor-plan";
import { lastRscLocs, loadPlan } from "@/modules/dashboard/floor-store";
import { listWorkplaces } from "@/modules/platform/branch";
import { requireUser } from "../../_lib/session";
import { ErrorBox, Notice, PageTitle } from "../../_ui";
import { resetPlanAction, savePlanAction } from "./actions";
import { PlanEditor } from "./editor";

/** 설정 › 작업장 › 배치도(대표 2026-12-05): 관제 '위치 현황'과 같은 공장 배치. 입고 차량 현황 '배치도' 보기가 이 배치를 쓴다 */
export default async function FloorPlanPage({ searchParams }: { searchParams: Promise<{ error?: string; notice?: string }> }) {
  const { error, notice } = await searchParams;
  const user = await requireUser();
  const canEdit = can(user, "workplace.edit");
  const db = await getDb();
  const [{ plan, saved }, wps, locs] = await Promise.all([loadPlan(db), listWorkplaces(db, { activeOnly: true }), lastRscLocs(db)]);
  return (
    <>
      <PageTitle
        help="settings.floorPlan"
        sub="입고 차량 현황의 '배치도' 보기가 쓰는 공장 배치입니다. 구역을 끌어 옮기고 오른쪽 아래 모서리로 크기를 맞춥니다."
        actions={
          <Link href="/repairs/sheet?v=plan" className="text-sm text-[var(--accent)] hover:underline">
            현황에서 보기
          </Link>
        }
      >
        배치도
      </PageTitle>
      <div className="mb-3 space-y-2">
        <ErrorBox message={error} />
        {notice && <Notice>{notice}</Notice>}
        {!saved && <Notice>아직 저장한 배치가 없어 관제 &lsquo;위치 현황&rsquo; 모양의 처음 배치를 보여 줍니다. 고치고 &lsquo;저장&rsquo;을 누르면 그대로 씁니다.</Notice>}
      </div>
      <PlanEditor
        plan={plan}
        workplaces={wps.map((w) => ({ id: w.id, name: w.name, bays: w.bays }))}
        rscLocs={locs}
        roles={FLOOR_ALERT_ROLES.map((r) => ({ value: r, label: ROLE_LABEL[r] }))}
        canEdit={canEdit}
        save={savePlanAction}
        reset={resetPlanAction}
      />
    </>
  );
}
