// 설정 › 견적 기준(대표 2026-12-04 "기준을 설정 한 곳에서 관리", "부위도 견적항목 번호 붙일 때 우선 순위도 설정").
// 이 화면: 차 부위 40개 표(차례·좌우·코드·그림 면·세부 부위·차형)와 부위 차례·같은 번호 안 차례 고치기, 바꾼 이력.
// 다른 견적 기준(같이 넣는 작업·공임 기준표·업체 단가표·세부 부위·테크베이 글 읽기·견적 숫자)은 맨 위 탭으로 잇는다.
import { getDb } from "@/db/runtime";
import { can } from "@/modules/auth/permissions";
import { BODY_PARTS, BODY_TYPES, type BodyType, partLabel, partsOf, VIEW_LABEL, viewsOf } from "@/modules/repair/body-map";
import { areaOf, CAT_STEPS, DEFAULT_BASIS, PART_AREAS } from "@/modules/repair/estimate-basis";
import { auditWhat, BASIS_AUDIT, basisAudit, basisHistory, isDefaultBasis, loadBasis } from "@/modules/repair/estimate-basis-store";
import { loadSubParts, subPartsOf } from "@/modules/repair/sub-parts";
import { seoulDateTime } from "@/modules/platform/time";
import { appUser } from "@/db/schema";
import { inArray } from "drizzle-orm";
import { SubmitButton } from "../../_submit";
import { requireUser } from "../../_lib/session";
import { Card, ErrorBox, Notice, PageTitle, Panels } from "../../_ui";
import { BasisTabs } from "../_basis-tabs";
import { resetBasisAction, revertBasisAction, saveCatOrderAction, savePartOrderAction } from "./actions";
import { OrderEditor, type OrderRow } from "./order-editor";

const BODIES = Object.keys(BODY_TYPES) as BodyType[];
const SHORT: Record<BodyType, string> = {
  sedan: "세단",
  hatch: "해치백",
  suv: "SUV",
  van: "승합",
  pickup: "픽업",
  truck: "1톤",
};
const VIEW_SHORT: Record<string, string> = {
  front: "앞",
  rear: "뒤",
  top: "위",
  left: "운전석 옆",
  right: "조수석 옆",
};

export default async function EstimateBasisPage({ searchParams }: { searchParams: Promise<{ tab?: string; error?: string; notice?: string }> }) {
  const q = await searchParams;
  const user = await requireUser();
  const canEdit = can(user, "settings.edit");
  const db = await getDb();
  const history = q.tab === "history";
  const [basis, extras] = await Promise.all([loadBasis(db), loadSubParts(db)]);
  const has = Object.fromEntries(BODIES.map((b) => [b, new Set(partsOf(b).map((p) => p.id))]));
  const partRows: OrderRow[] = BODY_PARTS.map((p) => {
    const subs = subPartsOf(extras, p.id);
    return {
      id: p.id,
      label: partLabel(p.id),
      head: PART_AREAS[areaOf(p.id)],
      cells: [
        <code key="c" className="text-xs whitespace-nowrap text-[var(--muted)]">
          {p.id}
        </code>,
        <span key="v" className="text-xs text-[var(--muted)] whitespace-nowrap">
          {viewsOf(p.id)
            .map((v) => VIEW_SHORT[v] ?? VIEW_LABEL[v])
            .join(" · ")}
        </span>,
        <span key="s" className="text-xs whitespace-nowrap" title={subs.join(", ")}>
          {subs.slice(0, 2).join(", ")}
          {subs.length > 2 && <span className="text-[var(--muted)]"> +{subs.length - 2}</span>}
        </span>,
        <span key="b" className="font-mono text-xs tracking-widest whitespace-nowrap" title={BODIES.map((b) => `${BODY_TYPES[b]} ${has[b].has(p.id) ? "있음" : "없음"}`).join(", ")}>
          {BODIES.map((b) => (has[b].has(p.id) ? "●" : "·")).join("")}
        </span>,
      ],
    };
  });
  const catRows: OrderRow[] = Object.entries(CAT_STEPS).map(([k, v]) => ({
    id: k,
    label: v.label,
  }));
  return (
    <>
      <PageTitle help="settings.estimateBasis" std="STD-03 4절" sub="견적에 쓰는 기준을 한곳에서 봅니다. 위 탭으로 같이 넣는 작업·공임 기준표·업체 단가표·세부 부위·테크베이 글 읽기·견적 숫자로 갑니다.">
        견적 기준
      </PageTitle>
      <BasisTabs on={history ? "history" : "order"} />
      <div className="mb-3 space-y-2">
        <ErrorBox message={q.error} />
        {q.notice && <Notice>{q.notice}</Notice>}
      </div>
      {history ? (
        <HistoryCards canEdit={canEdit} />
      ) : (
        // 왼쪽 넓은 부위 표, 오른쪽 좁은 칸(같은 번호 안 차례·번호가 붙는 때)이 따라온다(빈 공간 없이)
        <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_20rem]">
          <Card title={`차 부위 ${BODY_PARTS.length}개 · 차례`} help={{ kind: "panel", id: "set.partOrder" }}>
            <p className="mb-2 text-xs text-[var(--muted)]">
              진단 번호(1번, 2번…)와 견적 줄이 이 차례로 놓입니다. 코드·그림 면(운=운전석 옆, 조=조수석 옆)·차형(●있음 · 없음, 차례: {BODIES.map((b) => SHORT[b]).join("·")})은 차 그림과 묶여 있어 보기만 합니다.
              {!canEdit && " 차례는 대표가 바꿉니다."}
            </p>
            <OrderEditor rows={partRows} initial={basis.partOrder} canEdit={canEdit} action={savePartOrderAction} name="order" heads={["코드", "그림 면", "세부 부위", "차형"]} saveLabel="부위 차례 저장" />
            {canEdit && JSON.stringify(basis.partOrder) !== JSON.stringify(DEFAULT_BASIS.partOrder) && <ResetForm which="part" label="부위 차례를 처음 값으로" />}
          </Card>
          <div className="space-y-4 xl:sticky xl:top-20">
            <Card title="같은 번호 안 차례" help={{ kind: "panel", id: "set.catOrder" }}>
              <p className="mb-2 text-xs text-[var(--muted)]">한 번호(부위) 안의 견적 줄을 놓는 차례입니다. 새 견적과 &lsquo;번호순으로 정렬&rsquo;에 씁니다. 견적에서 ▲▼로 바꾼 줄은 그대로 둡니다.</p>
              <OrderEditor rows={catRows} initial={basis.catOrder} canEdit={canEdit} action={saveCatOrderAction} name="cats" saveLabel="같은 번호 안 차례 저장" />
              {canEdit && JSON.stringify(basis.catOrder) !== JSON.stringify(DEFAULT_BASIS.catOrder) && <ResetForm which="cat" label="같은 번호 안 차례를 처음 값으로" />}
            </Card>
            <Card title="번호가 붙는 때" help={{ kind: "panel", id: "set.renumber" }}>
              <ul className="list-disc space-y-1 pl-5 text-sm">
                <li>진단을 처음 채울 때(입고 도면·테크베이 요청에서 불러옴) 부위 차례로 1번부터 붙습니다.</li>
                <li>진단에서 손으로 더한 부위는 맨 뒤 번호를 받습니다.</li>
                <li>
                  견적의 <b>번호순으로 정렬</b>을 누르면, 고객에게 보내기 전(견적이 모두 작성 중·검토 요청이고 작업 지시서가 없을 때)에는 번호도 부위 차례로 다시 매깁니다.
                </li>
                <li>고객에게 보낸 뒤에는 번호는 그대로 두고 줄만 정렬합니다(고객·작업자가 본 번호가 바뀌지 않게).</li>
              </ul>
              {isDefaultBasis(basis) && <p className="mt-2 text-xs text-[var(--muted)]">지금은 처음 값(차를 한 바퀴 도는 차례: 앞 → 운전석 옆 → 뒤 → 조수석 옆 → 위·적재함)입니다.</p>}
            </Card>
          </div>
        </div>
      )}
    </>
  );
}

function ResetForm({ which, label }: { which: "part" | "cat"; label: string }) {
  return (
    <form action={resetBasisAction} className="mt-2">
      <input type="hidden" name="which" value={which} />
      <SubmitButton variant="secondary">{label}</SubmitButton>
    </form>
  );
}

async function HistoryCards({ canEdit }: { canEdit: boolean }) {
  const db = await getDb();
  const [mine, all] = await Promise.all([basisHistory(db), basisAudit(db)]);
  const names = new Map(
    (mine.length
      ? await db
          .select({ id: appUser.id, name: appUser.name })
          .from(appUser)
          .where(inArray(appUser.id, [...new Set(mine.map((h) => h.by))]))
      : []
    ).map((u) => [u.id, u.name]),
  );
  return (
    <Panels>
      <Card title="부위·같은 번호 안 차례 이력" help={{ kind: "panel", id: "set.basisHistory" }}>
        {mine.length ? (
          <ul className="divide-y divide-[var(--line)] text-sm">
            {mine.map((h) => (
              <li key={h.at} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
                <span>
                  <span className="text-[var(--muted)] tabular-nums">{seoulDateTime(h.at)}</span> {names.get(h.by) ?? ""} · {h.what}
                </span>
                {canEdit && (
                  <form action={revertBasisAction}>
                    <input type="hidden" name="at" value={h.at} />
                    <SubmitButton variant="secondary">이 바꿈 되돌리기</SubmitButton>
                  </form>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-[var(--muted)]">아직 바꾼 적이 없습니다(처음 값 그대로).</p>
        )}
      </Card>
      <Card wide title="견적 기준 바꾼 이력 전체" help={{ kind: "panel", id: "set.basisAudit" }}>
        {all.length ? (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-[var(--line)] text-left text-xs text-[var(--muted)]">
                  <th className="py-1.5 pr-3 font-medium">때</th>
                  <th className="py-1.5 pr-3 font-medium">누가</th>
                  <th className="py-1.5 pr-3 font-medium">무엇</th>
                  <th className="py-1.5 font-medium">내용</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--line)]">
                {all.map((a, i) => (
                  <tr key={i}>
                    <td className="py-1 pr-3 whitespace-nowrap tabular-nums text-[var(--muted)]">{seoulDateTime(a.at)}</td>
                    <td className="py-1 pr-3 whitespace-nowrap">{a.by ?? "—"}</td>
                    <td className="py-1 pr-3 whitespace-nowrap">{BASIS_AUDIT[a.action] ?? a.action}</td>
                    <td className="py-1">{auditWhat(a.after)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-sm text-[var(--muted)]">아직 기록이 없습니다.</p>
        )}
        <p className="mt-2 text-xs text-[var(--muted)]">공임 기준표·업체 단가표·테크베이 규칙은 그 화면에서도 이력과 되돌리기를 봅니다.</p>
      </Card>
    </Panels>
  );
}
