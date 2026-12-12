// 앱 설정 › 회사 전체(대표 2026-12-04 '제안대로'): 앱 안에 박혀 있던 앱 이름·짧은 이름·상태줄 색·시작 화면 바탕을 설정으로 꺼내고,
// 강조색·직원 처음 화면 모양을 정한다. 바꾼 이력·되돌리기·처음 값으로. 로고·아이콘 그림은 옆 탭(설정 › 로고·앱 아이콘).
import { inArray } from "drizzle-orm";
import { getDb } from "@/db/runtime";
import { appUser } from "@/db/schema";
import { can } from "@/modules/auth/permissions";
import { ACCENTS, contrast, DARK_BG, DEFAULT_LOOK, DENSITIES, FONT_STEPS, FONTS, LIGHT_BG, loadAppLook, LOCK_MINUTES, LOCK_TEXT_MAX, lockLabel, DISPLAYS, type Display, START_PAGES, type StartPage, HINT_DAYS, SESSION_HOURS, PHONE_DAYS, phoneDaysLabel, UNLOCK_METHODS, type UnlockMethod, WEATHER_SOURCES, type WeatherSource, LIVE_BACKUP_SEC, liveBackupLabel, lookDiff, lookHistory, SHORT_NAME_FIT, THEMES, type Accent, type Density, type Theme } from "@/modules/platform/app-look";
import { halfLabel, MENU_HALF_DAYS, MENU_ORDERS, type MenuOrder } from "@/modules/platform/menu-fav-rules";
import { PANEL_HELP } from "@/modules/help/panels";
import { seoulDateTime } from "@/modules/platform/time";
import { AssistForm } from "../../_assist";
import { CheckGroup, RadioRow, SelectField, TextField } from "../../_input";
import { requireUser } from "../../_lib/session";
import { SubmitButton } from "../../_submit";
import { Badge, Card, ErrorBox, Notice, PageTitle, Panels } from "../../_ui";
import { AppTabs } from "../../account/app-settings/tabs";
import { resetAppLookAction, revertAppLookAction, saveAppLookAction } from "./actions";

export const metadata = { title: "앱 설정(회사 전체)" };

const panelName = (k: string) => (k in PANEL_HELP ? PANEL_HELP[k as keyof typeof PANEL_HELP].title : k);
/** 패널 더하기 칸에 고를 수 있게 나오는 이름(같은 이름은 하나만) */
const PANEL_CHOICES = Object.entries(PANEL_HELP).map(([id, h]) => ({ value: `${h.title} (${id})` }));

export default async function CompanyAppSettingsPage({ searchParams }: { searchParams: Promise<{ error?: string; notice?: string }> }) {
  const { error, notice } = await searchParams;
  const user = await requireUser();
  const canEdit = can(user, "settings.edit");
  const db = await getDb();
  const [look, hist] = await Promise.all([loadAppLook(db), lookHistory(db)]);
  const names = new Map(
    (hist.length ? await db.select({ id: appUser.id, name: appUser.name }).from(appUser).where(inArray(appUser.id, [...new Set(hist.map((h) => h.by))])) : []).map((u) => [u.id, u.name]),
  );
  const changed = lookDiff(DEFAULT_LOOK, look);
  return (
    <>
      <PageTitle help="settings.app" sub="회사 전체에 똑같이 적용됩니다. 대표가 바꾸고, 바꾼 이력이 남습니다.">
        앱 설정
      </PageTitle>
      <AppTabs on="company" />
      <div className="mb-4 space-y-2">
        <ErrorBox message={error} />
        {notice && <Notice>{notice}</Notice>}
      </div>
      <AssistForm id="app-look" action={saveAppLookAction} fresh={JSON.stringify(look)}>
        <fieldset disabled={!canEdit} className="contents">
          <Panels min="26rem">
            <Card title="🏷 앱 이름" help={{ kind: "panel", id: "app.company" }}>
              <div className="space-y-3">
                <TextField help="app.name" name="name" required defaultValue={look.name} />
                <TextField help="app.shortName" name="shortName" required defaultValue={look.shortName} />
                {[...look.shortName].length > SHORT_NAME_FIT && <p className="text-xs text-[var(--warn)]">짧은 이름이 {SHORT_NAME_FIT}자보다 깁니다. 홈 화면에서 잘릴 수 있습니다(저장은 됩니다).</p>}
                <p className="text-xs text-[var(--muted)]">견적서·정비명세서의 상호 칸은 설정 › 사업장 정보를 따릅니다. 앱 주소는 설정 › 도메인.</p>
              </div>
            </Card>
            <Card title="🎨 색" help={{ kind: "panel", id: "app.company" }}>
              <div className="space-y-3">
                <RadioRow help="app.accent" name="accent" required defaultValue={look.accent} options={(Object.keys(ACCENTS) as Accent[]).map((a) => ({ value: a, label: ACCENTS[a].label }))} />
                <div className="flex flex-wrap gap-2 text-xs" aria-label="강조색 미리 보기">
                  {(Object.keys(ACCENTS) as Accent[]).map((a) => (
                    <span key={a} className="inline-flex items-center gap-1 rounded-md border border-[var(--line)] p-1 pr-2">
                      <span className="inline-block size-5 rounded" style={{ background: ACCENTS[a].light }} title={`밝은 화면 ${ACCENTS[a].light} · 대비 ${contrast(ACCENTS[a].light, LIGHT_BG).toFixed(1)}`} />
                      <span className="inline-block size-5 rounded" style={{ background: ACCENTS[a].dark }} title={`어두운 화면 ${ACCENTS[a].dark} · 대비 ${contrast(ACCENTS[a].dark, DARK_BG).toFixed(1)}`} />
                      {ACCENTS[a].label}
                    </span>
                  ))}
                </div>
                <TextField help="app.themeColor" name="themeColor" type="color" required defaultValue={look.themeColor} />
                <TextField help="app.bgColor" name="bgColor" type="color" required defaultValue={look.bgColor} />
              </div>
            </Card>
            <Card title="👥 직원 처음 화면 모양" help={{ kind: "panel", id: "app.company" }}>
              <div className="space-y-3">
                <RadioRow help="app.defTheme" name="defTheme" required defaultValue={look.defaults.theme} options={(Object.keys(THEMES) as Theme[]).map((t) => ({ value: t, label: THEMES[t] }))} />
                <RadioRow help="app.defFont" name="defFont" required defaultValue={look.defaults.font} options={FONT_STEPS.map((f) => ({ value: f, label: FONTS[f].label }))} />
                <RadioRow help="app.defDensity" name="defDensity" required defaultValue={look.defaults.density} options={(Object.keys(DENSITIES) as Density[]).map((d) => ({ value: d, label: DENSITIES[d] }))} />
              </div>
            </Card>
            <Card title="🔒 자리 비우기 잠금" help={{ kind: "panel", id: "app.lockCompany" }}>
              <div className="space-y-3">
                <SelectField help="app.lockPc" name="lockPc" required defaultValue={String(look.lock.pcMin)} options={LOCK_MINUTES.map((m) => ({ value: String(m), label: lockLabel(m) }))} />
                <SelectField help="app.lockPhone" name="lockPhone" required defaultValue={String(look.lock.phoneMin)} options={LOCK_MINUTES.map((m) => ({ value: String(m), label: lockLabel(m) }))} />
                <SelectField help="app.lockMobile" name="lockMobile" required defaultValue={String(look.lock.mobileMin)} options={LOCK_MINUTES.map((m) => ({ value: String(m), label: lockLabel(m) }))} />
                <SelectField help="app.lockShared" name="lockShared" required defaultValue={String(look.lock.sharedMin)} options={LOCK_MINUTES.map((m) => ({ value: String(m), label: lockLabel(m) }))} />
                <TextField help="app.lockText" name="lockText" required maxLength={LOCK_TEXT_MAX} defaultValue={look.lock.text} />
                <RadioRow help="app.lockWeather" name="lockWeather" required defaultValue={look.lock.weather ? "1" : "0"} options={[{ value: "1", label: "날씨 보임" }, { value: "0", label: "시각만" }]} />
                <RadioRow help="app.lockSource" name="lockSource" required defaultValue={look.lock.source} options={(Object.keys(WEATHER_SOURCES) as WeatherSource[]).map((k) => ({ value: k, label: WEATHER_SOURCES[k] }))} />
                <TextField help="app.lockPlace" name="lockPlace" maxLength={30} defaultValue={look.lock.place} />
                <RadioRow help="app.lockMethod" name="lockMethod" required defaultValue={look.lock.method} options={(Object.keys(UNLOCK_METHODS) as UnlockMethod[]).map((k) => ({ value: k, label: UNLOCK_METHODS[k] }))} />
                <RadioRow help="app.lockHide" name="lockHide" required defaultValue={look.lock.hide ? "1" : "0"} options={[{ value: "1", label: "내용 숨김" }, { value: "0", label: "내용 보임" }]} />
                <SelectField help="app.sessionHours" name="sessionHours" required defaultValue={String(look.lock.sessionHours)} options={SESSION_HOURS.map((h) => ({ value: String(h), label: `${h}시간` }))} />
                <SelectField help="app.phoneDays" name="phoneDays" required defaultValue={String(look.lock.phoneDays)} options={PHONE_DAYS.map((d) => ({ value: String(d), label: phoneDaysLabel(d) }))} />
              </div>
            </Card>
            <Card title="📱 홈 화면 앱·알림 처음 값" help={{ kind: "panel", id: "app.company" }}>
              <div className="space-y-3">
                <RadioRow help="app.display" name="display" required defaultValue={look.install.display} options={(Object.keys(DISPLAYS) as Display[]).map((d) => ({ value: d, label: DISPLAYS[d] }))} />
                <SelectField help="app.start" name="start" required defaultValue={look.install.start} options={(Object.keys(START_PAGES) as StartPage[]).map((p) => ({ value: p, label: START_PAGES[p] }))} />
                <RadioRow help="app.installHint" name="hint" required defaultValue={look.install.hint ? "1" : "0"} options={[{ value: "1", label: "보여 줌" }, { value: "0", label: "안 보여 줌" }]} />
                <SelectField help="app.hintDays" name="hintDays" required defaultValue={String(look.install.hintDays)} options={HINT_DAYS.map((d) => ({ value: String(d), label: `${d}일` }))} />
                <RadioRow help="app.askPush" name="askPush" required defaultValue={look.install.askPush ? "1" : "0"} options={[{ value: "1", label: "물어봄" }, { value: "0", label: "안 물어봄" }]} />
                <RadioRow help="app.hornDefault" name="horn" required defaultValue={look.install.horn ? "1" : "0"} options={[{ value: "1", label: "켬" }, { value: "0", label: "끔" }]} />
              </div>
            </Card>
            <Card title="☆ 자주 쓰는 메뉴 차례" help={{ kind: "panel", id: "app.menuFav" }}>
              <div className="space-y-3">
                <RadioRow help="app.menuOrder" name="menuOrder" required defaultValue={look.menu.order} options={(Object.keys(MENU_ORDERS) as MenuOrder[]).map((k) => ({ value: k, label: MENU_ORDERS[k] }))} />
                <SelectField help="app.menuHalf" name="menuHalf" required defaultValue={String(look.menu.halfDays)} options={MENU_HALF_DAYS.map((d) => ({ value: String(d), label: halfLabel(d) }))} />
                <p className="text-xs text-[var(--muted)]">직원은 각자 앱 설정 › 내 설정에서 차례 방식을 바꾸고 📌 고정할 수 있습니다. 이 값은 고치지 않은 직원에게 쓰입니다.</p>
              </div>
            </Card>
            <Card title="▾ 처음 접어 둘 패널" help={{ kind: "panel", id: "app.fold" }}>
              <div className="space-y-3">
                <RadioRow help="app.foldDiag" name="foldDiag" required defaultValue={look.panels.diagAfterWork ? "1" : "0"} options={[{ value: "1", label: "접어 둠" }, { value: "0", label: "펼쳐 둠" }]} />
                {look.panels.closed.length > 0 && <CheckGroup help="app.foldClosed" name="foldClosed" options={look.panels.closed.map((k) => ({ value: k, label: panelName(k) }))} defaultChecked={look.panels.closed} />}
                <TextField help="app.foldAdd" name="foldAdd" suggestions={PANEL_CHOICES} />
              </div>
            </Card>
            <Card title="⚡ 실시간 반영" help={{ kind: "panel", id: "app.live" }}>
              <div className="space-y-3">
                <RadioRow help="app.liveOn" name="liveOn" required defaultValue={look.live.on ? "1" : "0"} options={[{ value: "1", label: "켬(바로 반영)" }, { value: "0", label: "끔(예비 확인 간격마다)" }]} />
                <SelectField help="app.liveBackup" name="liveBackup" required defaultValue={String(look.live.backupSec)} options={LIVE_BACKUP_SEC.map((x) => ({ value: String(x), label: `${liveBackupLabel(x)}마다` }))} />
              </div>
            </Card>
          </Panels>
          {canEdit ? (
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <SubmitButton>저장</SubmitButton>
            </div>
          ) : (
            <p className="mt-4 text-sm text-[var(--muted)]">바꾸기는 대표만 할 수 있습니다(권한표 &lsquo;설정 바꾸기&rsquo;).</p>
          )}
        </fieldset>
      </AssistForm>
      <div className="mt-4">
        <Panels min="26rem">
          <Card
            title="바꾼 이력"
            help={{ kind: "panel", id: "app.history" }}
            actions={
              canEdit && changed ? (
                <form action={resetAppLookAction}>
                  <SubmitButton variant="secondary">처음 값으로</SubmitButton>
                </form>
              ) : changed ? null : (
                <Badge>처음 값 그대로</Badge>
              )
            }
          >
            {hist.length ? (
              <ul className="divide-y divide-[var(--line)] text-sm">
                {hist.map((h) => (
                  <li key={h.at} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
                    <span>
                      <span className="text-[var(--muted)] tabular-nums">{seoulDateTime(h.at)}</span> {names.get(h.by) ?? ""} · {h.what}
                    </span>
                    {canEdit && (
                      <form action={revertAppLookAction}>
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
        </Panels>
      </div>
    </>
  );
}
