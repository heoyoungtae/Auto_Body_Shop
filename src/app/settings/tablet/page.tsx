import Link from "next/link";
import { and, eq } from "drizzle-orm";
import { getDb } from "@/db/runtime";
import { appUser, userRole } from "@/db/schema";
import { can } from "@/modules/auth/permissions";
import { PART_TASKS } from "@/modules/repair/parts-task";
import { loadTablet, tabletPlaces } from "@/modules/repair/tablet";
import { SEND_MODE_LABEL } from "@/modules/repair/tablet-rules";
import { processLabel } from "@/modules/repair/work-rules";
import { AssistForm } from "../../_assist";
import { CheckGroup, MiniSelect, NumberField, RadioRow } from "../../_input";
import { requireUser } from "../../_lib/session";
import { SubmitButton } from "../../_submit";
import { Badge, Card, PageTitle } from "../../_ui";
import { saveTabletAction } from "./actions";

export const metadata = { title: "작업장 태블릿 설정" };

export default async function TabletSettingsPage() {
  const user = await requireUser();
  const db = await getDb();
  const [cfg, places, users, techs] = await Promise.all([
    loadTablet(db),
    tabletPlaces(db),
    db.select({ id: appUser.id, name: appUser.name, loginId: appUser.loginId }).from(appUser).where(eq(appUser.active, true)),
    db.select({ id: appUser.id, name: appUser.name }).from(appUser).innerJoin(userRole, eq(userRole.userId, appUser.id)).where(and(eq(appUser.active, true), eq(userRole.role, "technician"))),
  ]);
  const canEdit = can(user, "settings.edit");
  const ko = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, "ko");
  const userOpts = [...users].sort(ko).map((u) => ({ value: u.id, label: `${u.name} (${u.loginId})` }));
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
      <p className="text-sm">
        태블릿 주소: <b>https://app.jmotors.co.kr/work/tablet</b> {cfg.on && <Link className="underline" href="/work/tablet">열기</Link>}
      </p>
      <p className="text-sm">
        휴대폰 주소: <b>https://app.jmotors.co.kr/work/mine</b> {cfg.on && cfg.phone && <Link className="underline" href="/work/mine">열기</Link>}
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
              <CheckGroup help="tablet.accounts" name="accounts" options={userOpts} defaultChecked={cfg.accounts} />
              <NumberField help="tablet.idleMin" name="idleMin" unit="분" min={1} max={60} defaultValue={cfg.idleMin} />
            </div>
          </Card>
          <Card title="작업마다 기본 구역" help={{ kind: "panel", id: "set.tabletZones" }}>
            <div className="grid gap-2 sm:grid-cols-2">
              {PART_TASKS.filter((p) => p !== "parts").map((p) => (
                <label key={p} className="flex items-center justify-between gap-2 text-sm">
                  <span>{processLabel(p)}</span>
                  <MiniSelect help="tablet.zone" name={`zone_${p}`} defaultValue={cfg.zones[p] ?? ""} placeholder="정하지 않음(지금 자리 먼저)" options={placeOpts} />
                </label>
              ))}
            </div>
          </Card>
          <Card title="관제·상품화 앱으로 보내기" help={{ kind: "panel", id: "set.tabletSend" }}>
            <div className="space-y-3">
              <RadioRow help="tablet.rscSend" name="rscSend" defaultValue={cfg.rscSend} options={(["off", "pilot", "all"] as const).map((k) => ({ value: k, label: SEND_MODE_LABEL[k] }))} />
              <CheckGroup help="tablet.pilot" name="pilot" options={techOpts} defaultChecked={cfg.pilot} />
              <NumberField help="tablet.failStop" name="failStop" unit="번" min={1} max={10} defaultValue={cfg.failStop} />
            </div>
          </Card>
          <SubmitButton>저장</SubmitButton>
        </AssistForm>
      )}
    </div>
  );
}
