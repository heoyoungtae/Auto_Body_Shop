import Link from "@/app/_link";
import { and, eq } from "drizzle-orm";
import { getDb } from "@/db/runtime";
import { appUser, userRole } from "@/db/schema";
import { can } from "@/modules/auth/permissions";
import { PART_TASKS } from "@/modules/repair/parts-task";
import { loadTablet, tabletPlaces } from "@/modules/repair/tablet";
import { GATE_LABEL, MEDIA_DROP_LABEL, MEDIA_DROP_WHO, SEND_MODE_LABEL, SP_COMPLETE_LABEL, SP_COMPLETE_WHO, TAKEOVER_LABEL, type GateMode } from "@/modules/repair/tablet-rules";
import { processLabel } from "@/modules/repair/work-rules";
import { AssistForm } from "../../_assist";
import { CheckGroup, MiniSelect, NumberField, RadioRow, SelectField, TextField } from "../../_input";
import { requireUser } from "../../_lib/session";
import { SubmitButton } from "../../_submit";
import { Badge, Card, ErrorBox, fmtTime, Notice, PageTitle } from "../../_ui";
import { cookies } from "next/headers";
import { deviceOf, TABLET_DEVICE_COOKIE, tabletAccounts, tabletDevices } from "@/modules/repair/tablet-device";
import { faceOverview } from "@/modules/auth/face";
import { FACE_LEVEL_LABEL, secText, VERIFY_LABEL, type FaceLevel, type VerifyMode } from "@/modules/auth/face-rules";
import { SpCompletePick } from "./sp-complete-pick";
import { plateStats, type PlateStats } from "@/modules/repair/plate-check";
import { checkRscRightsAction, clearFaceAction, createTabletAccountAction, registerDeviceAction, removeDeviceAction, saveTabletAction } from "./actions";
import { loadRscRights, type RscRights } from "@/modules/partner/rsc-service";
import { josa } from "@/modules/platform/josa";

export const metadata = { title: "작업장 태블릿 설정" };

export default async function TabletSettingsPage({ searchParams }: { searchParams: Promise<{ error?: string; notice?: string }> }) {
  const q = await searchParams;
  const user = await requireUser();
  const db = await getDb();
  const [devices, tabAccts] = await Promise.all([tabletDevices(db), tabletAccounts(db)]);
  const here = await deviceOf(db, (await cookies()).get(TABLET_DEVICE_COOKIE)?.value);
  const nameOf = new Map(tabAccts.map((u) => [u.id, `${u.name} (${u.loginId})`]));
  const [cfg, places, users, techs] = await Promise.all([
    loadTablet(db),
    tabletPlaces(db),
    db.select({ id: appUser.id, name: appUser.name, loginId: appUser.loginId }).from(appUser).where(eq(appUser.active, true)),
    db.select({ id: appUser.id, name: appUser.name }).from(appUser).innerJoin(userRole, eq(userRole.userId, appUser.id)).where(and(eq(appUser.active, true), eq(userRole.role, "technician"))),
  ]);
  const canEdit = can(user, "settings.edit");
  const face = canEdit ? await faceOverview(db) : null;
  const ko = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, "ko");
  const userOpts = [...users].filter((u) => !tabAccts.some((t) => t.id === u.id)).sort(ko).map((u) => ({ value: u.id, label: `${u.name} (${u.loginId})` }));
  const staff = [...users].filter((u) => !tabAccts.some((t) => t.id === u.id)).sort(ko).map((u) => ({ id: u.id, name: u.name }));
  const spWho = [...cfg.spComplete.map((k) => SP_COMPLETE_LABEL[k]), ...staff.filter((u) => cfg.spCompleteUsers.includes(u.id)).map((u) => u.name)];
  const techOpts = [...new Map(techs.map((t) => [t.id, t])).values()].sort(ko).map((t) => ({ value: t.id, label: t.name }));
  const placeOpts = places.map((p) => ({ value: p.id, label: p.name }));
  const sw = [
    { value: "on", label: "작업장 태블릿 켜기" },
    { value: "phone", label: "휴대폰 '내 작업' 켜기" },
    { value: "clockFirst", label: "출근해야 칸을 누름" },
    { value: "fullscreen", label: "전체 화면(기본)" },
    { value: "partsOnSend", label: "발주서 보내면 부품 칸 시작" },
    { value: "spSend", label: "상품화 앱으로 결과보고서 보내기" },
    { value: "needResult", label: "결과 고른 뒤에만 사진·동영상·특이사항(사진 있으면 결과 비우기 막음)" },
  ];
  const plateOn = cfg.plate.on;
  const swOn = [cfg.on && "on", cfg.phone && "phone", cfg.clockFirst && "clockFirst", cfg.fullscreen && "fullscreen", cfg.partsOnSend && "partsOnSend", cfg.spSend && "spSend", cfg.needResult && "needResult"].filter((x): x is string => !!x);
  return (
    <div className="space-y-4">
      <PageTitle help="settings.tablet" actions={<Badge tone={cfg.on ? "ok" : "neutral"}>{cfg.on ? "켜짐" : "꺼짐"}</Badge>}>
        작업장 태블릿
      </PageTitle>
      <div className="space-y-2 empty:hidden">
        <ErrorBox message={q.error} />
        {q.notice && <Notice>{q.notice}</Notice>}
      </div>
      {/* 주소 두 줄 → 한 줄(대표 2026-12-11 '정리정돈') */}
      <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
        <span>
          태블릿 <b>app.jmotors.co.kr/work/tablet</b> {cfg.on && <Link className="text-[var(--accent)] hover:underline" href="/work/tablet">열기</Link>}
        </span>
        <span>
          휴대폰 <b>app.jmotors.co.kr/work/mine</b> {cfg.on && cfg.phone && <Link className="text-[var(--accent)] hover:underline" href="/work/mine">열기</Link>}
        </span>
      </p>
      {!canEdit ? (
        <Card title="지금 설정" help={{ kind: "panel", id: "set.tablet" }}>
          <p className="text-sm">
            {cfg.on ? "켜짐" : "꺼짐"} · 이름 풀림 {cfg.idleMin}분 · 본인 확인 {VERIFY_LABEL[cfg.verify]} · 관제 보내기 {SEND_MODE_LABEL[cfg.rscSend]} · 상품화 보내기 {cfg.spSend ? "켬" : "끔"} · 상품화 완료 {spWho.length ? spWho.join("·") : "우리 앱에서 안 함"}
          </p>
        </Card>
      ) : (
        <AssistForm id="tablet-set" action={saveTabletAction} className="space-y-4">
          <Card title="켜기·태블릿 계정" help={{ kind: "panel", id: "set.tablet" }}>
            <div className="space-y-3">
              <CheckGroup help="tablet.switches" name="sw" options={sw} defaultChecked={swOn} />
              <div className="flex flex-wrap items-start gap-3">
                <RadioRow help="tablet.takeover" name="takeover" defaultValue={cfg.takeover} options={(["off", "boss", "all"] as const).map((k) => ({ value: k, label: TAKEOVER_LABEL[k] }))} />
                <RadioRow help="tablet.undoWorker" name="undoWorker" defaultValue={cfg.undoWorker ? "1" : "0"} options={[{ value: "1", label: "작업자도 됨" }, { value: "0", label: "공장장·대표만" }]} />
                <RadioRow help="tablet.undoBy" name="undoBy" defaultValue={cfg.undoBy} options={[{ value: "company", label: "회사 관제 계정(관리자)" }, { value: "self", label: "누른 사람 관제 계정" }]} />
                <NumberField help="tablet.idleMin" name="idleMin" unit="분" min={1} max={60} defaultValue={cfg.idleMin} />
                <CheckGroup help="tablet.mediaDrop" name="mediaDrop" options={MEDIA_DROP_WHO.map((k) => ({ value: k, label: MEDIA_DROP_LABEL[k] }))} defaultChecked={cfg.mediaDrop} />
                <SpCompletePick roles={cfg.spComplete} users={cfg.spCompleteUsers} people={staff} />
              </div>
              <CheckGroup help="tablet.accounts" name="accounts" options={userOpts} defaultChecked={cfg.accounts} />
            </div>
          </Card>
          <Card title="본인 확인(이름 고른 뒤)" help={{ kind: "panel", id: "set.tabletVerify" }}>
            <div className="flex flex-wrap items-start gap-3">
              <RadioRow help="tablet.verify" name="verify" defaultValue={cfg.verify} options={(["none", "pin", "face"] as VerifyMode[]).map((k) => ({ value: k, label: VERIFY_LABEL[k] }))} />
              <RadioRow help="tablet.faceLevel" name="faceLevel" defaultValue={cfg.faceLevel} options={(["loose", "normal", "strict"] as FaceLevel[]).map((k) => ({ value: k, label: FACE_LEVEL_LABEL[k] }))} />
              <NumberField help="tablet.faceFails" name="faceFails" unit="번" min={1} max={5} defaultValue={cfg.faceFails} />
              <CheckGroup help="tablet.faceCamOn" name="faceCamOn" options={[{ value: "1", label: "카메라 늘 켜 두기" }]} defaultChecked={cfg.faceCamOn ? ["1"] : []} />
            </div>
          </Card>
          <Card title="작업마다 기본 구역" help={{ kind: "panel", id: "set.tabletZones" }}>
            <div className="flex flex-wrap gap-x-5 gap-y-2">
              {PART_TASKS.filter((p) => p !== "parts").map((p) => (
                <label key={p} className="flex items-center gap-2 whitespace-nowrap text-sm">
                  <span>{processLabel(p)}</span>
                  <MiniSelect help="tablet.zone" name={`zone_${p}`} defaultValue={cfg.zones[p] ?? ""} placeholder="정하지 않음" options={placeOpts} />
                </label>
              ))}
            </div>
          </Card>
          <Card title="관제·상품화 앱으로 보내기" help={{ kind: "panel", id: "set.tabletSend" }}>
            <div className="flex flex-wrap items-start gap-3">
              <RadioRow help="tablet.rscSend" name="rscSend" defaultValue={cfg.rscSend} options={(["off", "pilot", "all"] as const).map((k) => ({ value: k, label: SEND_MODE_LABEL[k] }))} />
              <NumberField help="tablet.failStop" name="failStop" unit="번" min={1} max={10} defaultValue={cfg.failStop} />
              <CheckGroup help="tablet.pilot" name="pilot" options={techOpts} defaultChecked={cfg.pilot} />
            </div>
          </Card>
          <Card title="다른 차 사진 찾기(번호판 판독)" help={{ kind: "panel", id: "set.tabletPlate" }}>
            <div className="flex flex-wrap items-start gap-3">
              <CheckGroup help="tablet.plateOn" name="sw" options={[{ value: "plate", label: "다른 차 사진 찾기 켜기" }]} defaultChecked={plateOn ? ["plate"] : []} />
              <NumberField help="tablet.plateDet" name="plateDet" unit="%" min={10} max={99} defaultValue={cfg.plate.det} />
              <NumberField help="tablet.plateMinW" name="plateMinW" unit="%" min={1} max={50} defaultValue={cfg.plate.minW} />
              <NumberField help="tablet.plateOcr" name="plateOcr" unit="%" min={10} max={99} defaultValue={cfg.plate.ocr} />
              <NumberField help="tablet.plateGap" name="plateGap" unit="분" min={1} max={60} defaultValue={cfg.plate.gap} />
              <NumberField help="tablet.plateBossMin" name="plateBossMin" unit="분" min={1} max={240} defaultValue={cfg.plate.bossMin} />
            </div>
          </Card>
          <Card title="결과보고서 교환/판금" help={{ kind: "panel", id: "set.tabletAcc" }}>
            <div className="flex flex-wrap items-start gap-3">
              <CheckGroup help="tablet.accOn" name="sw" options={[{ value: "acc", label: "진단에서 교환/판금 미리 체크" }]} defaultChecked={cfg.acc.on ? ["acc"] : []} />
              <CheckGroup
                help="tablet.accWhat"
                name="accWhat"
                options={[
                  { value: "exchange", label: "교환 → X(범퍼 교체 포함)" },
                  { value: "weld", label: "판금 → W" },
                  { value: "small", label: "작은 부품(세부 부위)도 그 판에 체크" },
                ]}
                defaultChecked={[cfg.acc.exchange && "exchange", cfg.acc.weld && "weld", cfg.acc.smallParts && "small"].filter((x): x is string => !!x)}
              />
            </div>
          </Card>
          <Card title="상품화 완료 조건" help={{ kind: "panel", id: "set.tabletSpGate" }}>
            <div className="flex flex-wrap items-start gap-3">
              <RadioRow help="tablet.spGateNone" name="spGateNone" defaultValue={cfg.spGate.none} options={(["block", "warn", "off"] as GateMode[]).map((k) => ({ value: k, label: GATE_LABEL[k] }))} />
              <RadioRow help="tablet.spGateNoMedia" name="spGateNoMedia" defaultValue={cfg.spGate.noMedia} options={(["block", "warn", "off"] as GateMode[]).map((k) => ({ value: k, label: GATE_LABEL[k] }))} />
              <CheckGroup help="tablet.spRejectTo" name="spRejectTo" options={SP_COMPLETE_WHO.map((k) => ({ value: k, label: SP_COMPLETE_LABEL[k] }))} defaultChecked={cfg.spGate.rejectTo} />
            </div>
          </Card>
          <SubmitButton>저장</SubmitButton>
        </AssistForm>
      )}
      {canEdit && <PlateStatsCard stats={await plateStats(db, cfg.plate)} />}
      {canEdit && <RscRightsCard r={await loadRscRights(db)} />}
      {face && (
        <Card title="얼굴 인식 동의 현황·시범 기록(최근 14일)" help={{ kind: "panel", id: "set.tabletFace" }}>
          <div className="space-y-2 text-sm">
            <p>
              얼굴 확인 {face.all.tries}번 · 통과 {face.all.rate == null ? "-" : `${face.all.rate}%`} · 걸린 시간 평균 {secText(face.all.avgMs)} · 늦을 때 {secText(face.all.slowMs)} · 얼굴 안 맞아 PIN {face.all.pin}번
            </p>
            {face.rows.length === 0 ? (
              <p className="text-[var(--muted)]">기술자가 없습니다.</p>
            ) : (
              <table className="w-full text-left">
                <thead className="text-[var(--muted)]">
                  <tr>
                    <th className="py-1 font-medium">작업자</th>
                    <th className="font-medium">동의</th>
                    <th className="font-medium">얼굴 등록</th>
                    <th className="font-medium">확인·통과</th>
                    <th className="font-medium">평균 시간</th>
                    <th className="font-medium">PIN 으로</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {face.rows.map((r) => (
                    <tr key={r.id} className="border-t border-[var(--line)]">
                      <td className="py-1.5 font-semibold">{r.name}</td>
                      <td>{r.consentAt ? <Badge tone="ok">동의 {fmtTime(r.consentAt)}</Badge> : <span className="text-[var(--muted)]">안 함</span>}</td>
                      <td>{r.enrolledAt ? fmtTime(r.enrolledAt) : <span className="text-[var(--muted)]">-</span>}</td>
                      <td>{r.stat.tries ? `${r.stat.tries}번 · ${r.stat.rate}%` : "-"}</td>
                      <td>{secText(r.stat.avgMs)}</td>
                      <td>{r.stat.pin || "-"}</td>
                      <td className="text-right">
                        {r.enrolledAt && (
                          <form action={clearFaceAction} data-confirm={`${r.name} 님이 등록한 얼굴 특징값을 지웁니다. 동의는 그대로이고, 본인이 다시 등록하기 전까지 태블릿에서는 PIN 으로 확인합니다.`}>
                            <input type="hidden" name="id" value={r.id} />
                            <SubmitButton variant="secondary">얼굴 지우기</SubmitButton>
                          </form>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <p className="text-xs text-[var(--muted)]">동의·얼굴 등록은 작업자 본인이 태블릿 ⚙ › 얼굴 등록에서 PIN 을 넣고 합니다(끄기는 내 계정에서도). 여기서는 등록된 얼굴을 지우는 것만 합니다.</p>
          </div>
        </Card>
      )}
      {canEdit && (
        <Card title={`태블릿 기기 ${devices.length}대`} help={{ kind: "panel", id: "set.tabletDevices" }}>
          <div className="space-y-3 text-sm">
            {devices.length > 0 && (
              <ul className="divide-y divide-[var(--line)]">
                {devices.map((d) => (
                  <li key={d.id} className="flex flex-wrap items-center gap-2 py-1.5">
                    <b>{d.name}</b>
                    {here?.id === d.id && <Badge tone="ok">지금 이 기기</Badge>}
                    <span className="text-[var(--muted)]">
                      {nameOf.get(d.userId) ?? "계정 없음"} · 등록 {fmtTime(d.at)}
                      {d.lastAt ? ` · 마지막 로그인 ${fmtTime(d.lastAt)}` : ""}
                    </span>
                    <form action={removeDeviceAction} className="ml-auto">
                      <input type="hidden" name="id" value={d.id} />
                      <SubmitButton variant="secondary">지우기</SubmitButton>
                    </form>
                  </li>
                ))}
              </ul>
            )}
            {here ? (
              <p>이 기기는 '{here.name}'{josa(here.name, "으로")} 등록되어 있습니다.</p>
            ) : !tabAccts.length ? (
              <AssistForm id="tablet-acct" action={createTabletAccountAction} className="flex flex-wrap items-end gap-3">
                <TextField help="tablet.acctName" name="acctName" defaultValue="작업장 태블릿" required />
                <TextField help="tablet.acctLogin" name="acctLogin" defaultValue="tablet" required autoCapitalize="none" spellCheck={false} lower />
                <SubmitButton>태블릿 계정 만들기</SubmitButton>
              </AssistForm>
            ) : (
              <AssistForm id="tablet-device" action={registerDeviceAction} className="flex flex-wrap items-end gap-3">
                <TextField help="tablet.deviceName" name="deviceName" defaultValue={`태블릿 ${devices.length + 1}`} required />
                <SelectField help="tablet.deviceUser" name="deviceUser" defaultValue={tabAccts[0].id} options={tabAccts.map((u) => ({ value: u.id, label: `${u.name} (${u.loginId})` }))} required />
                <SubmitButton>이 기기 등록</SubmitButton>
              </AssistForm>
            )}
          </div>
        </Card>
      )}
    </div>
  );
}

/** 번호판 판독 시험 결과(대표 2026-12-13 "저장된 사진으로 먼저 시험"): 미니PC가 1분마다 예전 사진도 조금씩 읽는다 */
function PlateStatsCard({ stats: x }: { stats: PlateStats }) {
  const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : "-");
  return (
    <Card title="번호판 판독 결과" help={{ kind: "panel", id: "set.tabletPlateStats" }}>
      <div className="space-y-2 text-sm">
        <p>
          결과보고서 사진 {x.photos.toLocaleString()}장 중 {x.read.toLocaleString()}장 읽음{x.left ? ` (남은 ${x.left.toLocaleString()}장은 1분마다 조금씩)` : ""} · 번호판 보임 {x.plates.toLocaleString()}장 · 믿을 만하게 읽힘 {x.trusted.toLocaleString()}장 · 그중 그 차 번호와 맞음 {x.mine.toLocaleString()}장({pct(x.mine, x.trusted)}) · 다른 차 의심 {x.suspects}장
        </p>
        <p className="text-[var(--muted)]">
          한 장 읽는 시간 평균 {x.avgMs == null ? "-" : `${(x.avgMs / 1000).toFixed(2)}초`} · 느릴 때 {x.slowMs == null ? "-" : `${(x.slowMs / 1000).toFixed(2)}초`}
          {x.errors ? ` · 못 읽은 사진 ${x.errors}장` : ""}
        </p>
        {x.recent.length > 0 && (
          <table className="w-full text-left">
            <thead className="text-[var(--muted)]">
              <tr>
                <th className="py-1 font-medium">사진</th>
                <th className="font-medium">올라간 차</th>
                <th className="font-medium">읽은 숫자</th>
                <th className="font-medium">의심한 차</th>
                <th className="font-medium">까닭</th>
              </tr>
            </thead>
            <tbody>
              {x.recent.map((r) => (
                <tr key={r.path} className="border-t border-[var(--line)]">
                  <td className="py-1">
                    <a href={`/api/files/${r.path}`} target="_blank" rel="noreferrer">
                      <img src={`/api/files/${r.path}`} alt="" className="h-12 w-16 rounded bg-black object-cover" loading="lazy" />
                    </a>
                  </td>
                  <td>
                    <Link className="text-[var(--accent)] hover:underline" href={`/repairs/${r.roId}`}>
                      {r.car}
                    </Link>
                  </td>
                  <td className="tabular-nums">{r.plate || "-"}</td>
                  <td>{r.other}</td>
                  <td>{r.why === "dup" ? "같은 사진" : r.why === "burst" ? "같은 묶음" : "번호판"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </Card>
  );
}

const yes = (v: boolean | undefined) => (v ? <b style={{ color: "var(--ok)" }}>됨</b> : <span className="text-[var(--muted)]">안 됨</span>);

/** 관제 권한 확인(대표 2026-12-14 "정확도·신뢰도 검증"): 작업자 관제 계정으로 '완료 취소'·'작업 시작 취소'가 되는지 */
function RscRightsCard({ r }: { r: RscRights | null }) {
  return (
    <Card id="rsc-rights" title="관제 권한 확인" help={{ kind: "panel", id: "set.tabletRscRights" }}>
      <form action={checkRscRightsAction} className="mb-2 flex flex-wrap items-center gap-3 text-sm">
        <SubmitButton variant="secondary">관제 권한 읽기</SubmitButton>
        <span className="text-[var(--muted)]">{r ? `마지막 ${fmtTime(new Date(r.at))}` : "아직 안 읽음"}</span>
      </form>
      {r && (
        <div className="overflow-x-auto">
          <table className="text-sm">
            <thead>
              <tr className="text-left text-[var(--muted)]">
                <th className="py-1 pr-3 font-medium">이름</th>
                <th className="py-1 pr-3 font-medium">관제 아이디</th>
                <th className="py-1 pr-3 font-medium">관제 역할</th>
                <th className="px-2 py-1 font-medium">고치기(태블릿)</th>
                <th className="px-2 py-1 font-medium">고치기(휴대폰)</th>
                <th className="px-2 py-1 font-medium">고치기(PC)</th>
              </tr>
            </thead>
            <tbody>
              {r.rows.map((x) => (
                <tr key={`${x.who}-${x.login}`} className="border-t border-[var(--line)]">
                  <td className="py-1 pr-3 whitespace-nowrap">{x.who}</td>
                  <td className="py-1 pr-3 whitespace-nowrap">{x.login}</td>
                  {x.error ? (
                    <td colSpan={4} className="py-1 pr-3 text-[var(--danger)]">
                      못 읽음: {x.error}
                    </td>
                  ) : (
                    <>
                      <td className="py-1 pr-3 whitespace-nowrap">{x.role}</td>
                      <td className="px-2 py-1 text-center">{yes(x.edit?.tablet)}</td>
                      <td className="px-2 py-1 text-center">{yes(x.edit?.mobile)}</td>
                      <td className="px-2 py-1 text-center">{yes(x.edit?.pc)}</td>
                    </>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
