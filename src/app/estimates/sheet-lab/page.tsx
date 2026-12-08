// 수리 업무 › 판금 사진 판독(시험). 대표 2026-12-08 "아직 직접 적용하지 말고 테스트 메뉴를 두고 확인하여 보자",
// "외부 API 안쓰고 자체 알고리즘으로". 사진에서 기준 물건(번호판·휠·자)과 손상 양 끝을 눌러 크기를 재고, 표시를 고르면
// 판금 단계표(설정 › 견적 기준 › 판금 단계, 테크베이 기준)의 규칙으로 단계·금액을 보인다. 지난 테크베이 차는 실제 청구와 맞춰 본다.
// 사진은 밖으로 보내지 않고, 견적·진단에는 아무것도 넣지 않는다.
import Link from "next/link";
import { getDb } from "@/db/runtime";
import { can } from "@/modules/auth/permissions";
import { BODY_PARTS, partLabel } from "@/modules/repair/body-map";
import { loadGrade, loadLab, loadRuns, roCases, userNames } from "@/modules/repair/sheet-grade";
import { labScore, type LabRun, sameTier, type SheetGrade, tierOf, tierWonText } from "@/modules/repair/sheet-grade-rules";
import { SubmitButton } from "../../_submit";
import { requireUser } from "../../_lib/session";
import { Badge, Card, Empty, ErrorBox, Notice, PageTitle, Panels } from "../../_ui";
import { removeRunAction } from "./actions";
import { LabJudge } from "./lab-judge";

const won = (n: number | null | undefined) => (n == null ? "—" : `${n.toLocaleString("ko-KR")}원`);
const tierName = (g: SheetGrade, k: string | null | undefined) => (k ? (tierOf(g, k)?.name ?? k) : "—");

function RunRow({ r, g, who, canRemove }: { r: LabRun; g: SheetGrade; who: string; canRemove: boolean }) {
  const hit = r.src === "ro" && r.result ? sameTier(g, r.result.tier, r.actualTier) : null;
  return (
    <li className="space-y-2 rounded-md border border-[var(--line)] p-3 text-sm">
      <p className="flex flex-wrap items-center gap-2">
        {r.src === "ro" ? (
          <Link className="font-medium text-[var(--accent)]" href={`/repairs/${r.roId}`}>
            {r.docNo} {r.label}
          </Link>
        ) : (
          <b>직접 올린 사진{r.part ? ` · ${partLabel(r.part)}` : ""}</b>
        )}
        <Badge tone="accent">
          {tierName(g, r.result.tier)} {r.result.won != null ? won(r.result.won) : ""}
        </Badge>
        {r.src === "ro" && (
          <span className="text-[var(--muted)]">
            실제 {won(r.actualWon)}({tierName(g, r.actualTier)})
          </span>
        )}
        {hit === true && <Badge tone="ok">맞음</Badge>}
        {hit === false && <Badge tone="warn">다름</Badge>}
      </p>
      <div className="flex flex-wrap gap-2">
        {r.photos.map((p) => (
          <a key={p} href={`/api/files/${p}`} target="_blank" rel="noreferrer">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={`/api/files/${p}`} alt="판독한 사진" className={`h-16 w-24 rounded object-cover ${p === r.measurePhoto ? "ring-2 ring-[var(--accent)]" : ""}`} loading="lazy" />
          </a>
        ))}
      </div>
      <p>근거: {r.result.why.join(" · ")}</p>
      <p className="text-xs text-[var(--muted)]">
        크기 {r.input.sizeCm != null ? `${r.input.sizeCm}cm` : "—"}
        {r.measure ? `(${r.measure.rulerName} 기준으로 잼)` : r.input.sizeCm != null ? "(적은 값)" : ""} · 깊이 {r.input.depthMm != null ? `${r.input.depthMm}mm` : "—"}
        {r.input.marks.length ? ` · 표시: ${r.input.marks.join(", ")}` : ""}
        {r.input.sheetAsked ? " · 요청이 판금" : ""}
      </p>
      {r.result.need.map((n) => (
        <p key={n} className="text-xs text-[var(--warn)]">
          확인: {n}
        </p>
      ))}
      {r.memo && <p className="text-xs text-[var(--muted)]">메모: {r.memo}</p>}
      <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--muted)]">
        <span>
          {r.at} · {who}
        </span>
        {canRemove && (
          <form action={removeRunAction}>
            <input type="hidden" name="id" value={r.id} />
            <SubmitButton variant="secondary">기록 지우기</SubmitButton>
          </form>
        )}
      </div>
    </li>
  );
}

export default async function SheetLabPage({ searchParams }: { searchParams: Promise<{ error?: string; notice?: string; all?: string; case?: string; done?: string }> }) {
  const q = await searchParams;
  const user = await requireUser();
  const db = await getDb();
  const [grade, lab, runs, cases] = await Promise.all([loadGrade(db), loadLab(db), loadRuns(db), roCases(db, 60)]);
  const names = await userNames(db, runs.map((r) => r.by));
  const canRun = can(user, "estimate.write") || can(user, "settings.edit");
  const score = labScore(grade, runs);
  const lastOf = new Map<string, LabRun>();
  for (const r of runs) if (r.damageId && !lastOf.has(r.damageId)) lastOf.set(r.damageId, r);
  const shownCases = q.all ? cases : cases.slice(0, 15);
  const shownRuns = q.all ? runs : runs.slice(0, 20);
  const kase = q.case ? cases.find((c) => c.damageId === q.case) : undefined;
  const parts = BODY_PARTS.map((p) => ({ value: p.id, label: partLabel(p.id) }));
  return (
    <>
      <PageTitle help="estimates.sheetLab" std="STD-03" sub="시험 메뉴입니다. 판독 결과는 여기 기록에만 남고 견적·진단에는 넣지 않습니다.">
        판금 사진 판독(시험)
      </PageTitle>
      <div className="mb-4 space-y-2">
        <ErrorBox message={q.error} />
        {q.notice && <Notice>{q.notice}</Notice>}
        {q.done && <Notice>판독을 기록했습니다.</Notice>}
        <p className="text-sm text-[var(--muted)]">
          기준({" "}
          <Link className="text-[var(--accent)]" href="/settings/sheet-grade">
            설정 › 견적 기준 › 판금 단계
          </Link>
          ): {grade.tiers.map((t) => `${t.name} ${tierWonText(t)}`).join(" · ")}
        </p>
      </div>
      <Panels min="26rem">
        {kase ? (
          <Card title={`${kase.docNo} ${kase.label} 판독`} help={{ kind: "panel", id: "sheetLab.cases" }} wide>
            {canRun ? <LabJudge key={kase.damageId} grade={grade} parts={parts} max={lab.photoMax} kase={kase} /> : <Notice>사진 판독 시험은 견적 담당·대표가 합니다.</Notice>}
            <Link className="mt-2 inline-block text-sm text-[var(--accent)]" href="/estimates/sheet-lab">
              닫기
            </Link>
          </Card>
        ) : (
          <Card title="사진 올려 판독" help={{ kind: "panel", id: "sheetLab.upload" }}>
            {canRun ? <LabJudge grade={grade} parts={parts} max={lab.photoMax} /> : <Notice>사진 판독 시험은 견적 담당·대표가 합니다.</Notice>}
          </Card>
        )}
        <Card title={`맞춰 본 결과${score.tried ? ` ${score.hit}/${score.tried} 맞음(${score.pct}%)` : ""}`} help={{ kind: "panel", id: "sheetLab.score" }}>
          {score.tried ? (
            <ul className="space-y-1 text-sm">
              <li>
                지난 테크베이 차 {score.tried}건 가운데 <b>{score.hit}건</b>이 실제 청구한 판금 단계와 같았습니다({score.pct}%).
              </li>
              <li>판독 금액과 실제 금액 차이 합: {won(score.wonGap)}</li>
              <li className="text-xs text-[var(--muted)]">한판(기본)과 범퍼 복원은 금액이 같아 같은 단계로 셉니다. 결과보고서 사진에는 작업 뒤 모습이 섞여 있어 손상 전 사진을 골라 재야 합니다.</li>
            </ul>
          ) : (
            <Empty>아직 맞춰 본 것이 없습니다. 아래 지난 테크베이 차에서 '판독'을 눌러 보세요.</Empty>
          )}
        </Card>
        <Card title="지난 테크베이 차와 맞춰 보기" help={{ kind: "panel", id: "sheetLab.cases" }} wide>
          {shownCases.length ? (
            <ul className="divide-y divide-[var(--line)] text-sm">
              {shownCases.map((c) => {
                const last = lastOf.get(c.damageId);
                return (
                  <li key={c.damageId} className="flex flex-wrap items-center gap-2 py-2">
                    <Link className="text-[var(--accent)]" href={`/repairs/${c.roId}`}>
                      {c.docNo}
                    </Link>
                    <span>{c.plate}</span>
                    <b>{c.label}</b>
                    {c.sheetAsked && <Badge tone="accent">요청이 판금</Badge>}
                    <span className="text-[var(--muted)]">실제 {won(c.actualWon)}</span>
                    <span className="text-[var(--muted)]">사진 {c.photos.length}장</span>
                    {last && (
                      <Badge tone={sameTier(grade, last.result.tier, last.actualTier) ? "ok" : "warn"}>
                        판독 {tierName(grade, last.result.tier)} {last.result.won != null ? won(last.result.won) : ""}
                      </Badge>
                    )}
                    {canRun && c.photos.length > 0 && (
                      <Link className="ml-auto text-[var(--accent)]" href={`/estimates/sheet-lab?case=${c.damageId}`}>
                        {last ? "다시 판독" : "판독"}
                      </Link>
                    )}
                  </li>
                );
              })}
            </ul>
          ) : (
            <Empty>판금 견적 줄이 있는 테크베이 수리 건이 없습니다.</Empty>
          )}
          {!q.all && cases.length > shownCases.length && (
            <Link className="mt-2 inline-block text-sm text-[var(--accent)]" href="/estimates/sheet-lab?all=1">
              {cases.length - shownCases.length}건 더 보기
            </Link>
          )}
        </Card>
        <Card title={`판독 기록 ${runs.length}건`} help={{ kind: "panel", id: "sheetLab.runs" }} wide>
          {shownRuns.length ? (
            <ul className="grid gap-3 xl:grid-cols-2">
              {shownRuns.map((r) => (
                <RunRow key={r.id} r={r} g={grade} who={names[r.by] ?? "—"} canRemove={canRun} />
              ))}
            </ul>
          ) : (
            <Empty>아직 판독한 사진이 없습니다.</Empty>
          )}
          {!q.all && runs.length > shownRuns.length && (
            <Link className="mt-2 inline-block text-sm text-[var(--accent)]" href="/estimates/sheet-lab?all=1">
              {runs.length - shownRuns.length}건 더 보기
            </Link>
          )}
        </Card>
      </Panels>
    </>
  );
}
