import Link from "next/link";
import { and, eq } from "drizzle-orm";
import { getDb } from "@/db/runtime";
import { appUser, userRole } from "@/db/schema";
import { can } from "@/modules/auth/permissions";
import { PART_TASKS } from "@/modules/repair/parts-task";
import { loadTablet, tabletPlaces } from "@/modules/repair/tablet";
import { MEDIA_DROP_LABEL, MEDIA_DROP_WHO, SEND_MODE_LABEL, TAKEOVER_LABEL } from "@/modules/repair/tablet-rules";
import { processLabel } from "@/modules/repair/work-rules";
import { AssistForm } from "../../_assist";
import { CheckGroup, MiniSelect, NumberField, RadioRow, SelectField, TextField } from "../../_input";
import { requireUser } from "../../_lib/session";
import { SubmitButton } from "../../_submit";
import { Badge, Card, ErrorBox, fmtTime, Notice, PageTitle } from "../../_ui";
import { cookies } from "next/headers";
import { deviceOf, TABLET_DEVICE_COOKIE, tabletAccounts, tabletDevices } from "@/modules/repair/tablet-device";
import { createTabletAccountAction, registerDeviceAction, removeDeviceAction, saveTabletAction } from "./actions";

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
  const ko = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, "ko");
  const userOpts = [...users].filter((u) => !tabAccts.some((t) => t.id === u.id)).sort(ko).map((u) => ({ value: u.id, label: `${u.name} (${u.loginId})` }));
  const techOpts = [...new Map(techs.map((t) => [t.id, t])).values()].sort(ko).map((t) => ({ value: t.id, label: t.name }));
  const placeOpts = places.map((p) => ({ value: p.id, label: p.name }));
  const sw = [
    { value: "on", label: "작업장 태블릿 켜기" },
    { value: "phone", label: "휴대폰 '내 작업' 켜기" },
    { value: "clockFirst", label: "출근해야 칸을 누름" },
    { value: "fullscreen", label: "전체 화면(기본)" },
    { value: "pinAsk", label: "이름 고른 뒤 PIN 묻기" },
    { value: "partsOnSend", label: "발주서 보내면 부품 칸 시작" },
    { value: "spSend", label: "상품화 앱으로 결과보고서 보내기" },
  ];
  const swOn = [cfg.on && "on", cfg.phone && "phone", cfg.clockFirst && "clockFirst", cfg.fullscreen && "fullscreen", cfg.pinAsk && "pinAsk", cfg.partsOnSend && "partsOnSend", cfg.spSend && "spSend"].filter((x): x is string => !!x);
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
            {cfg.on ? "켜짐" : "꺼짐"} · 이름 풀림 {cfg.idleMin}분 · PIN {cfg.pinAsk ? "물음" : "안 물음"} · 관제 보내기 {SEND_MODE_LABEL[cfg.rscSend]} · 상품화 보내기 {cfg.spSend ? "켬" : "끔"}
          </p>
        </Card>
      ) : (
        <AssistForm id="tablet-set" action={saveTabletAction} className="space-y-4">
          <Card title="켜기·태블릿 계정" help={{ kind: "panel", id: "set.tablet" }}>
            <div className="space-y-3">
              <CheckGroup help="tablet.switches" name="sw" options={sw} defaultChecked={swOn} />
              <div className="flex flex-wrap items-start gap-3">
                <RadioRow help="tablet.takeover" name="takeover" defaultValue={cfg.takeover} options={(["off", "boss", "all"] as const).map((k) => ({ value: k, label: TAKEOVER_LABEL[k] }))} />
                <NumberField help="tablet.idleMin" name="idleMin" unit="분" min={1} max={60} defaultValue={cfg.idleMin} />
                <CheckGroup help="tablet.mediaDrop" name="mediaDrop" options={MEDIA_DROP_WHO.map((k) => ({ value: k, label: MEDIA_DROP_LABEL[k] }))} defaultChecked={cfg.mediaDrop} />
              </div>
              <CheckGroup help="tablet.accounts" name="accounts" options={userOpts} defaultChecked={cfg.accounts} />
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
          <SubmitButton>저장</SubmitButton>
        </AssistForm>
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
              <p>이 기기는 '{here.name}'(으)로 등록되어 있습니다.</p>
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
