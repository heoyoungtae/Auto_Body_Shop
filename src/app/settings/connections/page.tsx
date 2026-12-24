// 설정 › 외부 연결(대표 2026-12-24 "API 등록은 설정 한곳으로 모으는 것을 검토하라 분류별 탭으로", '진행'):
// 바깥 서비스 키·계정을 넣는 곳을 한 화면 4탭으로 모은다. 원래 화면에는 상태 한 줄·'지금 확인'(시험)·이 화면 링크만 남긴다.
// 앱이 만들어 주는 값(통장·카드 연동 주소, TV 주소)과 도메인 계정 금고는 원래 화면에 둔다.
import Link from "@/app/_link";
import { getDb } from "@/db/runtime";
import { can } from "@/modules/auth/permissions";
import { giftOverview, smsOverview } from "@/modules/messaging/service";
import { LAW_API_GUIDE, lawWatchStatus } from "@/modules/money/law-watch";
import { rscInfo } from "@/modules/partner/rsc-service";
import { domainView } from "@/modules/platform/domain";
import { HOLIDAY_API_GUIDE, holidaySyncStatus } from "@/modules/platform/holidays";
import { serverOpsView } from "@/modules/platform/server-ops";
import { AssistForm } from "../../_assist";
import { PasswordField, TextField } from "../../_input";
import { requireUser } from "../../_lib/session";
import { SubmitButton } from "../../_submit";
import { Badge, buttonClass, Card, ErrorBox, fmtTime, Notice, PageTitle, Panels } from "../../_ui";
import { saveHolidayKeyAction } from "../calendar/actions";
import { submitTokenAction } from "../domain/actions";
import { saveLawKeyAction } from "../laws/actions";
import { saveGiftAction, saveSmsAction } from "../messaging-actions";
import { ProviderPicker } from "../provider-picker";
import { RscCard } from "../techbay/rsc-card";
import { CONN } from "./back";

export const CONN_TABS = [
  { v: "public", label: "공공·정부" },
  { v: "msg", label: "문자·알림" },
  { v: "partner", label: "거래처 연동" },
  { v: "server", label: "서버·도메인" },
] as const;
type Tab = (typeof CONN_TABS)[number]["v"];

export default async function ConnectionsPage({ searchParams }: { searchParams: Promise<{ tab?: string; notice?: string; error?: string }> }) {
  const q = await searchParams;
  const user = await requireUser();
  const owner = user.roles.includes("owner");
  const tab: Tab = CONN_TABS.some((t) => t.v === q.tab) ? (q.tab as Tab) : "public";
  const back = `${CONN}?tab=${tab}`;
  const db = await getDb();
  const Back = () => <input type="hidden" name="back" value={back} />;
  const ownerOnly = <p className="text-xs text-[var(--muted)]">키는 대표가 넣습니다.</p>;
  return (
    <>
      <PageTitle help="settings.connections" sub="바깥 서비스의 키·계정을 한곳에서 넣습니다. 각 화면에는 연결 상태와 '지금 확인'만 남아 있습니다.">
        외부 연결
      </PageTitle>
      <div className="mb-3 space-y-2">
        <ErrorBox message={q.error} />
        {q.notice && <Notice>{q.notice}</Notice>}
      </div>
      <nav className="no-print mb-4 flex flex-wrap gap-1.5" aria-label="외부 연결 탭">
        {CONN_TABS.map((t) => (
          <Link key={t.v} href={`${CONN}?tab=${t.v}`} className={buttonClass(t.v === tab ? "primary" : "secondary")} aria-current={t.v === tab ? "page" : undefined}>
            {t.label}
          </Link>
        ))}
      </nav>
      <Panels>
        {tab === "public" && (await publicCards())}
        {tab === "msg" && (await msgCards())}
        {tab === "partner" && <RscCard info={await rscInfo(db)} canEdit={can(user, "settings.edit")} back={back} />}
        {tab === "server" && (await serverCards())}
      </Panels>
    </>
  );

  async function publicCards() {
    const law = await lawWatchStatus(db);
    const hol = await holidaySyncStatus(db);
    const ip = (await serverOpsView(db)).status?.publicIp ?? "";
    return (
      <>
        <Card title="법제처 Open API(OC 값)" help={{ kind: "panel", id: "set.lawApi" }}>
          <div className="space-y-2 text-sm">
            <p className="flex flex-wrap items-center gap-2">
              {law.hasKey ? <Badge tone="ok">연결됨</Badge> : <Badge tone="danger">OC 값 없음</Badge>}
              <span>쓰는 곳: 설정 › 법령 근거(매일 법령 개정 확인)</span>
            </p>
            {law.lastAt && (
              <p className="text-xs text-[var(--muted)]">
                마지막 확인 {fmtTime(new Date(law.lastAt))}: {law.lastMessage}
              </p>
            )}
            <p className="text-xs">
              <span className="text-[var(--muted)]">신청 때 등록 ·</span> 도메인 <b>app.jmotors.co.kr</b> · 서버 IP <b>{ip || "(설정 › 서버 › 서버 정보의 공인 IP)"}</b> ·{" "}
              <a href={LAW_API_GUIDE} target="_blank" rel="noreferrer" className="text-[var(--accent)] underline">
                open.law.go.kr
              </a>
            </p>
            {owner ? (
              <div className="flex flex-wrap items-center gap-2">
                <AssistForm id="conn-law-key" action={saveLawKeyAction} className="flex flex-wrap items-center gap-2">
                  <Back />
                  <div className="w-72 max-w-full">
                    <TextField help="tax.lawKey" label="OC 값" noHelp name="lawKey" type="password" autoComplete="off" required={!law.hasKey} />
                  </div>
                  <SubmitButton variant="secondary">{law.hasKey ? "바꾸기" : "저장"}</SubmitButton>
                </AssistForm>
                {law.hasKey && (
                  <AssistForm id="conn-law-clear" action={saveLawKeyAction} guard={false}>
                    <Back />
                    <input type="hidden" name="intent" value="clear" />
                    <SubmitButton variant="danger">지우기</SubmitButton>
                  </AssistForm>
                )}
              </div>
            ) : (
              ownerOnly
            )}
          </div>
        </Card>
        <Card title="공공데이터포털 인증키" help={{ kind: "panel", id: "set.dataGoKr" }}>
          <div className="space-y-2 text-sm">
            <p className="flex flex-wrap items-center gap-2">
              {hol.hasKey ? <Badge tone="ok">저장됨</Badge> : <Badge tone="warn">없음</Badge>}
              {hol.lastAt && (
                <span className="text-xs text-[var(--muted)]">
                  공휴일 마지막 {fmtTime(hol.lastAt)} · {hol.lastMessage}
                </span>
              )}
            </p>
            <ul className="list-disc pl-5 text-xs text-[var(--muted)]">
              <li>공휴일 자동 갱신(한국천문연구원 특일 정보) · 설정 › 영업일·휴무일</li>
              <li>사업자 상태 확인(국세청) · 설정 › 사업장 정보, 협력업체 휴·폐업 확인</li>
              <li>잠금 화면 날씨(기상청 단기예보) · 앱 설정에서 기상청을 고른 경우</li>
            </ul>
            {owner ? (
              <AssistForm id="conn-data-key" action={saveHolidayKeyAction} className="space-y-2">
                <Back />
                <TextField help="conn.dataKey" name="apiKey" type="password" autoComplete="off" required={!hol.hasKey} />
                <div className="flex flex-wrap gap-2">
                  <SubmitButton name="intent" value="save" variant="secondary">
                    {hol.hasKey ? "인증키 바꾸기" : "인증키 저장"}
                  </SubmitButton>
                  {hol.hasKey && (
                    <SubmitButton name="intent" value="clear" variant="danger" noValidate>
                      인증키 지우기
                    </SubmitButton>
                  )}
                </div>
              </AssistForm>
            ) : (
              ownerOnly
            )}
            <p className="text-xs text-[var(--muted)]">
              받는 곳:{" "}
              <a href={HOLIDAY_API_GUIDE} target="_blank" rel="noreferrer" className="text-[var(--accent)] underline">
                공공데이터포털
              </a>{" "}
              → 로그인 → 세 서비스 각각 활용신청 → 마이페이지의 일반 인증키(Decoding)를 넣습니다. 키는 하나로 같이 씁니다.
            </p>
          </div>
        </Card>
      </>
    );
  }

  async function msgCards() {
    const sms = await smsOverview(db);
    const gift = await giftOverview(db);
    const smsCur = sms.providers.find((p) => p.id === sms.current)!;
    const giftCur = gift.providers.find((p) => p.id === gift.provider)!;
    return (
      <>
        <Card title="문자·알림톡 대행사" help={{ kind: "panel", id: "sms.guide" }}>
          <p className="mb-2 flex flex-wrap items-center gap-2 text-sm">
            지금 <b>{smsCur.label}</b> {sms.current === "demo" ? <Badge tone="warn">데모 · 보내지 않음</Badge> : <Badge tone="ok">실제 발송</Badge>}
            <Link href="/settings/messaging" className="text-xs text-[var(--accent)]">
              발신번호·연결 시험 →
            </Link>
          </p>
          {owner ? (
            <AssistForm id="conn-sms" action={saveSmsAction} className="space-y-3">
              <Back />
              <ProviderPicker providers={sms.providers} current={sms.current} help="sms.provider" credHelp="sms.cred" checkHelp="sms.checklist" checked={sms.checklist} />
              <SubmitButton>저장</SubmitButton>
            </AssistForm>
          ) : (
            ownerOnly
          )}
        </Card>
        <Card title="기프티콘 공급사" help={{ kind: "panel", id: "gift.conn" }}>
          <p className="mb-2 flex flex-wrap items-center gap-2 text-sm">
            지금 <b>{giftCur.label}</b> {gift.provider === "demo" ? <Badge tone="warn">데모 · 돈이 나가지 않음</Badge> : <Badge tone="ok">실제 발송</Badge>}
            <Link href="/settings/gift" className="text-xs text-[var(--accent)]">
              보이는 모양·한도·잔액 →
            </Link>
          </p>
          {owner ? (
            <AssistForm id="conn-gift" action={saveGiftAction} className="space-y-3">
              <Back />
              <ProviderPicker providers={gift.providers} current={gift.provider} help="gift.provider" credHelp="gift.cred" checkHelp="gift.checklist" checked={gift.checklist} />
              <SubmitButton>저장</SubmitButton>
            </AssistForm>
          ) : (
            ownerOnly
          )}
        </Card>
      </>
    );
  }

  async function serverCards() {
    const v = await domainView(db);
    const tok = v.info.token;
    return (
      <Card title="클라우드플레어 API 토큰" help={{ kind: "panel", id: "domain.token" }}>
        <div className="space-y-2 text-sm">
          <p>
            {tok ? (
              <>
                끝 <b className="font-mono">…{tok.last4}</b> · {tok.ok ? <Badge tone="ok">맞음</Badge> : <Badge tone="danger">맞지 않음({tok.status})</Badge>}
                {tok.expiresOn && <> · {tok.expiresOn.slice(0, 10)}까지</>} · {fmtTime(tok.checkedAt)} 확인
              </>
            ) : (
              "서버에 토큰이 없거나 아직 확인하지 않았습니다."
            )}
          </p>
          <p className="text-xs text-[var(--muted)]">쓰는 곳: 주소 자동 고치기(DDNS)·인증서. 토큰은 미니 PC 설정 파일에만 있고 앱에는 끝 4자리만 보입니다.</p>
          {v.tokenPending && <Notice>새 토큰(끝 …{v.tokenPending.last4})을 서버가 가져가기를 기다리는 중입니다({fmtTime(v.tokenPending.at)} 넣음).</Notice>}
          {v.tokenResult && (
            <p>
              마지막 바꾸기 {fmtTime(v.tokenResult.at)}: {v.tokenResult.ok ? <Badge tone="ok">저장됨</Badge> : <Badge tone="danger">실패</Badge>} {v.tokenResult.message}
            </p>
          )}
          {owner ? (
            <form action={submitTokenAction} className="space-y-2">
              <Back />
              <PasswordField help="domain.token" name="token" required autoComplete="off" />
              <SubmitButton variant="secondary">서버로 보내기</SubmitButton>
            </form>
          ) : (
            ownerOnly
          )}
          <p className="text-xs">
            <Link href="/settings/domain" className="text-[var(--accent)]">
              도메인 정보·계정 금고 →
            </Link>
          </p>
        </div>
      </Card>
    );
  }
}
