import Link from "@/app/_link";
import { reqPhotosOf } from "@/modules/partner/techbay-req-photos";
import { RequestPhotos } from "../../../request-photos";
import { notFound, redirect } from "next/navigation";
import { getDb } from "@/db/runtime";
import { rolesFor } from "@/modules/auth/permissions";
import { reworkMemoOf, techbayCheckView } from "@/modules/partner/techbay-check";
import { resolveCheck } from "@/modules/partner/techbay-items";
import { reworkHintOf, vehicleRos } from "@/modules/repair/rework-store";
import { guessDefect, priorLabel } from "@/modules/repair/rework-rules";
import { requireUser } from "../../../_lib/session";
import { Card, ErrorBox, Notice, PageTitle } from "../../../_ui";
import { techbayCheckAction } from "./actions";
import { resumeAction } from "../../../repairs/parts-out-actions";
import { resumeHintOf } from "@/modules/repair/parts-out";
import { noRepairHintOf } from "@/modules/repair/no-repair";
import { SubmitButton } from "../../../_submit";
import { TechbayCheckForm } from "./check-form";
import { techbayFastOn } from "@/modules/repair/techbay-fast";
import { josa } from "@/modules/platform/josa";

const STAFF = rolesFor("repair.write");

/** 테크베이 작업 내용 확인: 입고로 넘기기 전에 작업 항목을 줄마다 풀어 손상 부위로 나누고, 빠진 줄이 없는지 확인한다(대표 결정 2026-11-22) */
export default async function TechbayCheckPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string; notice?: string }> }) {
  const { id } = await params;
  const { error, notice } = await searchParams;
  await requireUser([...STAFF]);
  const v = await techbayCheckView(await getDb(), id);
  if (!v) notFound();
  if (v.consult.result === "converted") redirect(`/consults/${id}`);
  // 재접수(보증 재작업)일 수 있으면 알리고 고르게 한다(대표 2026-12-07, 막지 않음)
  const db = await getDb();
  const hint = await reworkHintOf(db, id);
  const priors = v.consult.vehicleId ? (await vehicleRos(db, v.consult.vehicleId)).map((p) => ({ value: p.id, label: priorLabel(p) })) : [];
  // 재접수 메모(대표 2026-12-10): 불량 줄만 다시 고치고 다른 요청 줄도 있으면 '일부 보증'(불량 줄만 0원)
  const { loadReworkConfig } = await import("@/modules/repair/rework-store");
  const rcfg = await loadReworkConfig(db);
  const rm = reworkMemoOf(v, resolveCheck(v.items, {}, v.words, v.car.body, v.rules).lines, (t) => guessDefect(t, rcfg));
  const someBad = !!rm?.badReqs.length && rm.badReqs.length < v.items.length;
  const rework = {
    text: hint?.text ?? null,
    priors,
    mode: hint?.words.length ? (someBad ? "part" : "all") : "none",
    priorRoId: hint?.prior[0]?.id ?? null,
    reason: rm?.reason ?? null,
    defect: rm?.defect ?? null,
    badReqs: rm?.badReqs ?? [],
    extra: rm?.extra ?? [],
  };
  // 같은 차가 부품대기로 나가 있으면 '이어 받기'(대표 2026-12-07 같은 수리 건 이어가기)
  const resume = await resumeHintOf(db, id);
  // 최근 수리 없이 출고한 같은 차(대표 2026-12-10): 알리기만, 새 수리 건으로 받는다
  const nr = await noRepairHintOf(db, id);
  // 한 번에 견적이 켜져 있는데 차량 기록·테크베이 주문 모두 주행거리를 모르면, 입고 점검에서 멈추지 않게 여기서 받는다(대표 2026-12-08)
  const tbMileage = Number((v.order.payload as { mileage?: unknown } | null)?.mileage) || 0;
  const askMileage = !v.mileage && !tbMileage && (await techbayFastOn(db));
  return (
    <>
      <PageTitle
        help="consults.techbayCheck"
        crumbs={[{ label: `상담 ${v.consult.docNo}`, href: `/consults/${id}` }]}
        std="STD-02 5절"
        sub={`${v.plateNo} · 상담 ${v.consult.docNo} · 테크베이 주문 ${v.order.extNo ?? v.order.extId}. 작업 항목을 줄마다 손상 부위로 나눴습니다. 확인 필요(△)·못 알아봄(✕) 줄을 모두 정리하면 입고가 시작됩니다.`}
      >
        테크베이 작업 내용 확인
      </PageTitle>
      <div className="mb-4 space-y-2">
        <ErrorBox message={error} />
        {notice && <Notice>{notice}</Notice>}
      </div>
      {resume && (
        <div className="mb-4">
          <Card title="부품대기 재입고" help={{ kind: "panel", id: "tb.resume" }}>
            <form action={resumeAction} className="space-y-2 text-sm">
              <input type="hidden" name="consultId" value={id} />
              <input type="hidden" name="roId" value={resume.roId} />
              <p className="rounded-md border border-[var(--warn)] bg-[var(--warn-soft)] px-3 py-2">
                ⚠ 이 차는 {resume.docNo}{josa(resume.docNo, "으로")} 부품대기 출고 중입니다({resume.days}일째 · 기다리는 부품: {resume.note}). 부품이 와서 다시 들어온 차면 이어 받으세요. 새 견적은 넣지 않습니다.
              </p>
              <SubmitButton>{resume.docNo}에 이어 받기</SubmitButton>
            </form>
          </Card>
        </div>
      )}
      {nr && (
        <div className="mb-4">
          <Card title="최근 수리 없이 출고한 차" help={{ kind: "panel", id: "tb.noRepairHint" }}>
            <p className="rounded-md border border-[var(--warn)] bg-[var(--warn-soft)] px-3 py-2 text-sm">
              ⚠ {nr.days}일 전 <Link href={`/repairs/${nr.roId}#no-repair`} className="font-semibold text-[var(--accent)] hover:underline">{nr.docNo}</Link>로 수리 없이 출고한 차입니다({nr.reason}). 이번에 고칠지 업체와 맞춘 뒤 입고하세요.
            </p>
          </Card>
        </div>
      )}
      {reqPhotosOf(v.order.payload).length > 0 && (
        <div className="mb-4">
          <Card title="요청 사진" help={{ kind: "panel", id: "tb.reqPhotos" }}>
            <RequestPhotos groups={reqPhotosOf(v.order.payload)} />
          </Card>
        </div>
      )}
      {v.items.length ? (
        <TechbayCheckForm consultId={id} items={v.items} words={v.words} rules={v.rules} car={v.car} suggest={v.suggest} rework={rework} askMileage={askMileage} action={techbayCheckAction} />
      ) : (
        <Card title="작업 항목 없음" help={{ kind: "panel", id: "tb.check" }}>
          <p className="text-sm text-[var(--muted)]">이 주문에는 작업 항목이 없습니다. 상담에서 &lsquo;입고 시작&rsquo;을 누르면 바로 입고됩니다.</p>
        </Card>
      )}
    </>
  );
}
