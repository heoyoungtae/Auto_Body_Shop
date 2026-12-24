// 설정 › 법령 근거(대표 2026-12-23): 앱 글 속 법령 근거를 한곳에 모으고, 법제처 Open API로 매일 법령 개정을 확인해 근거 조문을 새로 받는다.
// OC 값(법제처 Open API 사용자 ID) 신청 절차와 입력도 여기서 한다(예전 회계 › 세금·절세에서 옮김).
import Link from "@/app/_link";
import { getDb } from "@/db/runtime";
import { baseLawOf, LAW_ALIAS, lawKeyOf, lawViewHref } from "@/modules/law/cite";
import { innerTargets, LAW_REFS, lawSummaries, refLaws } from "@/modules/law/store";
import { LAW_API_GUIDE, lawWatchStatus, WATCHED_LAWS, legalLawNames } from "@/modules/money/law-watch";
import { serverOpsView } from "@/modules/platform/server-ops";
import { AssistForm } from "../../_assist";
import { TextField } from "../../_input";
import { requireUser } from "../../_lib/session";
import { SubmitButton } from "../../_submit";
import { Badge, Card, ErrorBox, fmtTime, Notice, PageTitle, Panels } from "../../_ui";
import { checkLawsAction, saveLawKeyAction } from "./actions";
import { LawFind } from "./law-find";
import { artAreas, lawAreaOf, loadLawAreaEdits } from "@/modules/law/areas";

export default async function LawsPage({ searchParams }: { searchParams: Promise<{ notice?: string; error?: string }> }) {
  const q = await searchParams;
  const user = await requireUser();
  const owner = user.roles.includes("owner");
  const db = await getDb();
  const st = await lawWatchStatus(db);
  const ip = (await serverOpsView(db)).status?.publicIp ?? "";
  const legal = await legalLawNames(db);
  const inner = await innerTargets(db);
  const names = [...new Set([...refLaws(), ...WATCHED_LAWS.map((l) => l.name), ...inner.keys()])].sort((a, b) => a.localeCompare(b, "ko"));
  const all = await lawSummaries(db, names);
  const own = new Set([...refLaws(), ...WATCHED_LAWS.map((l) => l.name)]);
  // 앱 근거·세법·보험 법령은 위 표, 근거 조문 본문이 가리켜 이어 받는 법령은 아래 따로(대표 2026-12-24 목록이 78개로 늘어 섞임)
  const rows = all.filter((r) => own.has(r.law));
  const linkedRows = all.filter((r) => !own.has(r.law));
  const open = all.filter((r) => r.open);
  // 찾기 칸이 보는 글: 정식 이름 + 줄임말
  const findText = (law: string) => [law, ...Object.entries(LAW_ALIAS).filter(([, v]) => lawKeyOf(v) === lawKeyOf(baseLawOf(law))).map(([k]) => k)].join(" ");
  const places = LAW_REFS.reduce((t, r) => t + r.places.length, 0);
  // 업무 분야(조문 단위). 앱 근거 법령은 조문마다, 본문에서 이어진 법령은 법령 종류로
  const arts = artAreas(LAW_REFS, await loadLawAreaEdits(db));
  const artsOf = (law: string) => Object.entries(arts).filter(([l]) => lawKeyOf(l) === lawKeyOf(law)).flatMap(([, m]) => Object.entries(m));
  const areasOf = (law: string) => {
    const a = new Set(artsOf(law).flatMap(([, v]) => v));
    if (!a.size) lawAreaOf(law).forEach((x) => a.add(x));
    return [...a].join(" ");
  };
  const areaArts: Record<string, Record<string, string[]>> = {};
  for (const r of rows) areaArts[r.law] = Object.fromEntries(artsOf(r.law));
  return (
    <>
      <PageTitle help="settings.laws">법령 근거</PageTitle>
      {q.notice && <Notice>{q.notice}</Notice>}
      <ErrorBox message={q.error} />
      <Panels>
        {/* 화면 정리정돈(대표 2026-12-23): 설명·신청 순서는 패널 제목 ?로, 상태·등록 값·입력은 한 줄씩 폭 끝까지 */}
        <Card wide title="법제처 Open API 연결" help={{ kind: "panel", id: "set.lawApi" }}>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
            {st.hasKey ? <Badge tone="ok">연결됨</Badge> : <Badge tone="danger">OC 값 없음</Badge>}
            <span>{st.hasKey ? "매일 새벽 4시 30분에 확인합니다." : "OC 값이 없어 법령을 확인하지 못합니다."}</span>
            {st.lastAt && (
              <span className="text-xs text-[var(--muted)]">
                마지막 확인 {fmtTime(new Date(st.lastAt))}: {st.lastMessage}
              </span>
            )}
          </div>
          <p className="mt-1 text-sm">
            <span className="text-[var(--muted)]">신청 때 등록 ·</span> 도메인 <b>app.jmotors.co.kr</b> · 서버 IP <b>{ip || "(설정 › 서버 › 서버 정보의 공인 IP)"}</b>
            {" · "}
            <a href={LAW_API_GUIDE} target="_blank" rel="noreferrer" className="text-[var(--accent)] underline">
              open.law.go.kr
            </a>
          </p>
          {st.hasKey && st.lastStatus === "failed" && (st.lastMessage ?? "").includes("법제처 거절") && (
            <p className="mt-1 text-xs text-[var(--danger)]">서버 IP가 바뀌었으면 open.law.go.kr 마이페이지에서 위 서버 IP로 고칩니다.</p>
          )}
          {(st.notFound.length > 0 || st.syncFail.length > 0) && (
            <div className="mt-1 text-xs text-[var(--warn)]">
              {st.notFound.length > 0 && <p>법제처에서 못 찾은 이름: {st.notFound.join(", ")}</p>}
              {st.syncFail.length > 0 && <p>조문을 못 받은 법령: {st.syncFail.join(", ")}</p>}
            </div>
          )}
          {owner ? (
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <AssistForm id="law-key" action={saveLawKeyAction} className="flex flex-wrap items-center gap-2">
                <div className="w-80 max-w-full">
                  <TextField help="tax.lawKey" label="OC 값" noHelp name="lawKey" type="password" autoComplete="off" required={!st.hasKey} />
                </div>
                <SubmitButton variant="secondary">{st.hasKey ? "바꾸기" : "저장"}</SubmitButton>
              </AssistForm>
              {st.hasKey && (
                <>
                  <AssistForm id="law-check" action={checkLawsAction} guard={false}>
                    <SubmitButton variant="secondary">지금 확인</SubmitButton>
                  </AssistForm>
                  <AssistForm id="law-clear" action={saveLawKeyAction} guard={false}>
                    <input type="hidden" name="intent" value="clear" />
                    <SubmitButton variant="danger">OC 값 지우기</SubmitButton>
                  </AssistForm>
                </>
              )}
            </div>
          ) : (
            <p className="mt-1 text-xs text-[var(--muted)]">OC 값은 대표가 넣습니다.</p>
          )}
        </Card>
        {open.length > 0 && (
          <Card wide title={`확인할 개정 ${open.length}건`} help={{ kind: "panel", id: "set.lawOpen" }}>
            <ul className="divide-y divide-[var(--line)] text-sm">
              {open.map((r) => (
                <li key={r.law} className="py-1.5">
                  <Link href={lawViewHref(r.law)} className="font-medium text-[var(--accent)]">
                    {r.law}
                  </Link>{" "}
                  <span className="text-xs text-[var(--muted)]">
                    {r.effective} 시행 · 근거 {r.changedJos.length ? `${r.changedJos.length}개 조 바뀜` : "조 그대로"}
                    {r.hasOldNew ? " · 신구조문대비표 있음" : ""}
                  </span>
                </li>
              ))}
            </ul>
          </Card>
        )}
        <Card wide title={`법령 ${rows.length}개 · 근거 ${LAW_REFS.length}개 조 · 앱 글 ${places}곳`} help={{ kind: "panel", id: "set.lawList" }} afterHelp={<LawFind areaArts={areaArts} />}>
          <p data-law-none hidden className="mb-2 text-sm text-[var(--muted)]">
            맞는 법령·조문이 없습니다.
          </p>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-[var(--muted)]">
                <tr>
                  <th className="w-full py-1 pr-2">법령</th>
                  <th className="whitespace-nowrap py-1 pr-2 text-right" title="앱이 근거로 쓰는 조 수">근거 조</th>
                  <th className="whitespace-nowrap py-1 pr-2 text-right" title="그 조를 쓰는 앱 글 수">앱 글</th>
                  <th className="whitespace-nowrap py-1 pr-2">공포일</th>
                  <th className="whitespace-nowrap py-1 pr-2">시행일</th>
                  <th className="whitespace-nowrap py-1">상태</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.law} data-law={findText(r.law)} data-law-name={r.law} data-law-areas={areasOf(r.law)} className="border-t border-[var(--line)] align-top">
                    <td className="py-1 pr-2">
                      <Link href={lawViewHref(r.law)} className="text-[var(--accent)]">
                        {r.law}
                      </Link>
                      {legal.includes(r.law) && <span className="ml-1 text-xs text-[var(--muted)]">· 법규 대장</span>}
                      <span data-law-hits className="block" />
                    </td>
                    <td className="py-1 pr-2 text-right tabular-nums">{r.refs}</td>
                    <td className="py-1 pr-2 text-right tabular-nums">{r.places}</td>
                    <td className="whitespace-nowrap py-1 pr-2 tabular-nums">{r.promulgated || "-"}</td>
                    <td className="whitespace-nowrap py-1 pr-2 tabular-nums">{r.effective || "-"}</td>
                    <td className="whitespace-nowrap py-1">
                      {r.repealed ? <Badge tone="danger">폐지됨</Badge> : r.open ? <Badge tone="warn">개정 확인 필요</Badge> : r.versionId ? <Badge tone="ok">최신</Badge> : <Badge>아직 안 받음</Badge>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
        {linkedRows.length > 0 && (
          <Card wide title={`본문에서 이어진 법령 ${linkedRows.length}개`} help={{ kind: "panel", id: "set.lawLinkedList" }}>
            <ul className="grid gap-x-4 text-sm sm:grid-cols-2 lg:grid-cols-3">
              {linkedRows.map((r) => (
                <li key={r.law} data-law={findText(r.law)} data-law-name={r.law} data-law-areas={areasOf(r.law)} className="flex flex-wrap items-center justify-between gap-x-2 border-t border-[var(--line)] py-1">
                  <span className="min-w-0 truncate">
                    <Link href={lawViewHref(r.law)} className="text-[var(--accent)]">
                      {r.law}
                    </Link>{" "}
                    <span className="text-xs text-[var(--muted)]">{inner.get(r.law)?.size ?? 0}개 조</span>
                  </span>
                  {r.repealed ? <Badge tone="danger">폐지됨</Badge> : r.open ? <Badge tone="warn">개정 확인 필요</Badge> : r.versionId ? <Badge tone="ok">최신</Badge> : <Badge>아직 안 받음</Badge>}
                  <span data-law-hits className="basis-full" />
                </li>
              ))}
            </ul>
          </Card>
        )}
      </Panels>
    </>
  );
}
