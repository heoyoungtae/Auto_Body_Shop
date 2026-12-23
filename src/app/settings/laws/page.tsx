// 설정 › 법령 근거(대표 2026-12-23): 앱 글 속 법령 근거를 한곳에 모으고, 법제처 Open API로 매일 법령 개정을 확인해 근거 조문을 새로 받는다.
// OC 값(법제처 Open API 사용자 ID) 신청 절차와 입력도 여기서 한다(예전 회계 › 세금·절세에서 옮김).
import Link from "@/app/_link";
import { getDb } from "@/db/runtime";
import { lawViewHref } from "@/modules/law/cite";
import { LAW_REFS, lawSummaries, refLaws } from "@/modules/law/store";
import { LAW_API_GUIDE, lawWatchStatus, WATCHED_LAWS, legalLawNames } from "@/modules/money/law-watch";
import { serverOpsView } from "@/modules/platform/server-ops";
import { AssistForm } from "../../_assist";
import { TextField } from "../../_input";
import { requireUser } from "../../_lib/session";
import { SubmitButton } from "../../_submit";
import { Badge, Card, ErrorBox, fmtTime, Notice, PageTitle, Panels } from "../../_ui";
import { checkLawsAction, saveLawKeyAction } from "./actions";

export default async function LawsPage({ searchParams }: { searchParams: Promise<{ notice?: string; error?: string }> }) {
  const q = await searchParams;
  const user = await requireUser();
  const owner = user.roles.includes("owner");
  const db = await getDb();
  const st = await lawWatchStatus(db);
  const ip = (await serverOpsView(db)).status?.publicIp ?? "";
  const legal = await legalLawNames(db);
  const names = [...new Set([...refLaws(), ...WATCHED_LAWS.map((l) => l.name)])].sort((a, b) => a.localeCompare(b, "ko"));
  const rows = await lawSummaries(db, names);
  const open = rows.filter((r) => r.open);
  const places = LAW_REFS.reduce((t, r) => t + r.places.length, 0);
  return (
    <>
      <PageTitle help="settings.laws" sub="앱 글에 적힌 법령 근거와 그 조문입니다. 법이 바뀌면 조문을 새로 받아 보이고 대표에게 알립니다.">
        법령 근거
      </PageTitle>
      {q.notice && <Notice>{q.notice}</Notice>}
      <ErrorBox message={q.error} />
      <Panels>
        <Card title="법제처 Open API 연결" help={{ kind: "panel", id: "set.lawApi" }}>
          <p className="text-sm">
            {st.hasKey ? <Badge tone="ok">연결됨</Badge> : <Badge tone="danger">OC 값 없음</Badge>}{" "}
            {st.hasKey ? "매일 새벽 4시 30분에 확인합니다." : "OC 값이 없어 법령을 확인하지 못합니다."}
          </p>
          {st.lastAt && (
            <p className="mt-1 text-xs text-[var(--muted)]">
              마지막 확인 {fmtTime(new Date(st.lastAt))}: {st.lastMessage}
            </p>
          )}
          {st.hasKey && st.lastStatus === "failed" && (st.lastMessage ?? "").includes("법제처 거절") && (
            <p className="mt-1 text-xs text-[var(--danger)]">
              서버 인터넷 주소가 바뀌었으면 open.law.go.kr 마이페이지에서 서버 IP를 <b>{ip || "지금 공인 IP"}</b>로 고칩니다.
            </p>
          )}
          {!st.hasKey && (
            <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm">
              <li>
                <a href={LAW_API_GUIDE} target="_blank" rel="noreferrer" className="text-[var(--accent)] underline">
                  국가법령정보 공동활용(open.law.go.kr)
                </a>
                에 회원 가입합니다(무료).
              </li>
              <li>
                위 메뉴 &lsquo;OPEN API&rsquo; › &lsquo;OPEN API 신청&rsquo;에서 사용 목적(사내 업무 앱의 법령 근거 확인)을 적고, 서버 도메인 <b>app.jmotors.co.kr</b>과 서버 IP{" "}
                <b>{ip || "(설정 › 서버 › 서버 정보의 공인 IP)"}</b>를 꼭 등록합니다. 등록하지 않으면 법제처가 &lsquo;사용자 정보 검증에 실패&rsquo;로 거절합니다. 법령 종류는 &lsquo;법령&rsquo;을 고릅니다.
              </li>
              <li>승인 메일이 오면(보통 하루~이틀), 가입한 이메일의 @ 앞부분이 OC 값입니다. 아래 칸에 넣고 저장합니다.</li>
              <li>&lsquo;지금 확인&rsquo;을 눌러 &lsquo;법령 ○개 확인&rsquo;이 나오면 끝입니다. 첫 확인은 근거 조문을 받느라 며칠에 나눠 받습니다.</li>
            </ol>
          )}
          {owner ? (
            <div className="mt-3 grid gap-2">
              <AssistForm id="law-key" action={saveLawKeyAction} className="grid gap-2 md:grid-cols-[1fr_auto] md:items-end">
                <TextField help="tax.lawKey" name="lawKey" type="password" autoComplete="off" required={!st.hasKey} />
                <SubmitButton variant="secondary">{st.hasKey ? "바꾸기" : "저장"}</SubmitButton>
              </AssistForm>
              {st.hasKey && (
                <div className="flex flex-wrap gap-2">
                  <AssistForm id="law-check" action={checkLawsAction} guard={false}>
                    <SubmitButton variant="secondary">지금 확인</SubmitButton>
                  </AssistForm>
                  <AssistForm id="law-clear" action={saveLawKeyAction} guard={false}>
                    <input type="hidden" name="intent" value="clear" />
                    <SubmitButton variant="danger">OC 값 지우기</SubmitButton>
                  </AssistForm>
                </div>
              )}
            </div>
          ) : (
            <p className="mt-2 text-xs text-[var(--muted)]">OC 값은 대표가 넣습니다.</p>
          )}
          {(st.notFound.length > 0 || st.syncFail.length > 0) && (
            <div className="mt-2 text-xs text-[var(--warn)]">
              {st.notFound.length > 0 && <p>법제처에서 못 찾은 이름: {st.notFound.join(", ")}</p>}
              {st.syncFail.length > 0 && <p>조문을 못 받은 법령: {st.syncFail.join(", ")}</p>}
            </div>
          )}
        </Card>
        <Card title={`확인할 개정 ${open.length}건`} help={{ kind: "panel", id: "set.lawOpen" }}>
          {open.length === 0 ? (
            <p className="text-sm text-[var(--muted)]">확인할 개정이 없습니다.</p>
          ) : (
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
          )}
        </Card>
        <Card wide title={`법령 ${rows.length}개 · 근거 ${LAW_REFS.length}개 조 · 앱 글 ${places}곳`} help={{ kind: "panel", id: "set.lawList" }}>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-[var(--muted)]">
                <tr>
                  <th className="py-1 pr-2">법령</th>
                  <th className="py-1 pr-2">근거 조</th>
                  <th className="py-1 pr-2">앱 글</th>
                  <th className="py-1 pr-2">공포일</th>
                  <th className="py-1 pr-2">시행일</th>
                  <th className="py-1">상태</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.law} className="border-t border-[var(--line)]">
                    <td className="py-1 pr-2">
                      <Link href={lawViewHref(r.law)} className="text-[var(--accent)]">
                        {r.law}
                      </Link>
                      {legal.includes(r.law) && <span className="ml-1 text-xs text-[var(--muted)]">· 법규 대장</span>}
                    </td>
                    <td className="py-1 pr-2 tabular-nums">{r.refs}</td>
                    <td className="py-1 pr-2 tabular-nums">{r.places}</td>
                    <td className="py-1 pr-2 tabular-nums">{r.promulgated || "-"}</td>
                    <td className="py-1 pr-2 tabular-nums">{r.effective || "-"}</td>
                    <td className="py-1">
                      {r.open ? <Badge tone="warn">개정 확인 필요</Badge> : r.versionId ? <Badge tone="ok">최신</Badge> : <Badge>아직 안 받음</Badge>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      </Panels>
    </>
  );
}
