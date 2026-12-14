// 앱 설정 › 내 설정(대표 2026-12-04 '제안대로'): 화면 모양(내 계정)·이 기기 알림·소리·앱으로 쓰기·이 기기가 기억해 둔 것.
// 회사 전체(앱 이름·색·직원 처음 값)는 설정 › 앱 설정(/settings/app-settings), 업무 규칙은 설정 › 규칙 한눈에.
import Link from "@/app/_link";
import { cookies } from "next/headers";
import { getDb } from "@/db/runtime";
import { effectiveUi, isStartPage, loadAppLook, loadUserUi, lockLabel, parseDeviceUi, SHARED_DEVICE_COOKIE, START_COOKIE, START_PAGES, UI_DEVICE_COOKIE } from "@/modules/platform/app-look";
import { requireUser } from "../../_lib/session";
import { DeviceAlerts } from "../../_app-alerts";
import { LookPicker } from "../../_look";
import { Badge, Card, PageTitle, Panels } from "../../_ui";
import { AppTabs } from "./tabs";
import { MenuFavCard } from "./menu-fav";
import { EMPTY_FAV, loadMenuFav, loadMenuUse } from "@/modules/platform/menu-fav";
import { FOLD_DEVICES, foldCount, loadUserFolds, type FoldDevice } from "@/modules/platform/panel-fold";
import { clearMyFolds } from "../../_fold-action";
import { DeviceMemory, InstallCard, SharedToggle, StartAndAwake } from "./device";
import { AssistForm } from "../../_assist";
import { PasswordField, TextField } from "../../_input";
import { SubmitButton } from "../../_submit";
import { LockButton } from "../../_lock";
import { setPinAction } from "../../lock/actions";
import { ErrorBox, Notice } from "../../_ui";
import { can } from "@/modules/auth/permissions";
import { myFace } from "@/modules/auth/face";
import { loadTablet } from "@/modules/repair/tablet";
import { FaceCard } from "./face-card";

export const metadata = { title: "앱 설정" };

const Where = ({ device }: { device?: boolean }) => (device ? <Badge>이 기기에만 저장</Badge> : <Badge tone="accent">내 계정에 저장</Badge>);

export default async function MyAppSettingsPage({ searchParams }: { searchParams: Promise<{ error?: string; notice?: string }> }) {
  const { error, notice } = await searchParams;
  const user = await requireUser();
  const db = await getDb();
  const [look, mine, fav, uses, folds] = await Promise.all([loadAppLook(db), loadUserUi(db, user.id), loadMenuFav(db, user.id), loadMenuUse(db, user.id), loadUserFolds(db, user.id)]);
  const jar = await cookies();
  const device = parseDeviceUi(jar.get(UI_DEVICE_COOKIE)?.value);
  const shared = jar.get(SHARED_DEVICE_COOKIE)?.value === "1";
  const L = look.lock;
  // 태블릿 얼굴 인식 동의(대표 2026-12-11): 작업하는 사람만
  const worker = can(user, "work.do");
  const [face, tab] = worker ? await Promise.all([myFace(db, user.id), loadTablet(db)]) : [null, null];
  const ui = effectiveUi(look, mine, device);
  const t = {
    look: <>🎨 화면 모양 <Where device={!!device} /></>,
    alerts: <>🔔 이 기기 알림·소리 <Where device /></>,
    install: <>📱 앱으로 쓰기 <Where device /></>,
    memory: <>🧠 이 기기가 기억해 둔 것 <Where device /></>,
    fav: <>☆ 자주 쓰는 메뉴 <Where /></>,
    fold: <>▾ 내가 접은 패널 <Where /></>,
    face: <>🙂 태블릿 얼굴 인식 <Badge tone="accent">본인만 켜고 끔</Badge></>,
    lock: <>🔒 자리 비우기 잠금 <Badge tone="accent">PIN 은 내 계정</Badge> <Badge>공용 기기는 이 기기</Badge></>,
  };
  return (
    <>
      <PageTitle
        help="account.app"
        sub={
          <>
            화면 모양·알림 소리·홈 화면 앱으로 쓰기를 한곳에서. 업무 규칙은{" "}
            <Link href="/settings/rules" className="text-[var(--accent)] hover:underline">
              설정 › 규칙 한눈에
            </Link>
            에 있습니다.
          </>
        }
      >
        앱 설정
      </PageTitle>
      <AppTabs on="mine" />
      <div className="mb-4 space-y-2">
        <ErrorBox message={error} />
        {notice && <Notice>{notice}</Notice>}
      </div>
      <Panels min="26rem">
        <Card title={t.look} help={{ kind: "panel", id: "app.look" }}>
          <LookPicker ui={{ theme: ui.theme, font: ui.font, density: ui.density }} deviceOnly={!!device} hasMine={!!mine} />
        </Card>
        <Card title={t.alerts} help={{ kind: "panel", id: "notifications.device" }}>
          <DeviceAlerts />
          <p className="mt-2 border-t border-[var(--line)] pt-2 text-xs text-[var(--muted)]">
            알림을 몇 시에 묶어 받을지는 회사 전체 설정(
            <Link href="/settings/simplify" className="text-[var(--accent)] hover:underline">
              설정 › 간소화
            </Link>
            )을 따릅니다.
          </p>
        </Card>
        <Card id="menu-fav" title={t.fav} help={{ kind: "panel", id: "app.myMenuFav" }}>
          <MenuFavCard fav={fav ?? EMPTY_FAV} uses={uses} rules={look.menu} />
        </Card>
        <Card title={t.install} help={{ kind: "panel", id: "app.install" }}>
          <InstallCard appName={look.shortName}>
            <StartAndAwake start={isStartPage(jar.get(START_COOKIE)?.value) ? jar.get(START_COOKIE)!.value : ""} companyStart={look.install.start} pages={Object.entries(START_PAGES)} />
          </InstallCard>
        </Card>
        <Card title={t.lock} help={{ kind: "panel", id: "app.lock" }}>
          <div className="space-y-2 text-sm">
            <div className="max-w-xs rounded-md border border-[var(--line-strong)]">
              <LockButton />
            </div>
            <p className="text-xs text-[var(--muted)]">
              손을 안 대면 저절로 잠깁니다(회사 전체: PC {lockLabel(L.pcMin)} · 휴대폰 {lockLabel(L.phoneMin)} · 태블릿 {lockLabel(L.mobileMin)} · 공용 기기 {lockLabel(L.sharedMin)} 뒤 로그아웃). 잠겨도 쓰던 화면·입력은 그대로입니다.
            </p>
            <div className="border-t border-[var(--line)] pt-2">
              <SharedToggle on={shared} />
            </div>
            <div className="border-t border-[var(--line)] pt-2">
              <p className="mb-2">
                잠금 PIN: <b>{user.hasPin ? "정해 둠 ●●●●" : "없음(비밀번호로 풂)"}</b>
                {L.method === "password" && <span className="ml-1 text-xs text-[var(--muted)]">· 지금은 회사 설정이 &lsquo;비밀번호만&rsquo;이라 PIN 은 쓰지 않습니다</span>}
              </p>
              <AssistForm id="lock-pin" action={setPinAction} className="space-y-3">
                <TextField help="lock.pin" name="pin" type="password" inputMode="numeric" autoComplete="off" maxLength={6} />
                <PasswordField help="lock.password" name="password" required autoComplete="current-password" />
                <SubmitButton variant="secondary">{user.hasPin ? "PIN 바꾸기" : "PIN 정하기"}</SubmitButton>
              </AssistForm>
            </div>
          </div>
        </Card>
        {face && tab && (
          <Card id="face" title={t.face} help={{ kind: "panel", id: "app.face" }}>
            <FaceCard consentAt={face.consentAt?.toISOString() ?? null} enrolledAt={face.enrolledAt?.toISOString() ?? null} samples={face.samples} verify={tab.verify} />
          </Card>
        )}
        <Card title={t.fold} help={{ kind: "panel", id: "app.myFold" }}>
          <div className="space-y-3 text-sm">
            <p>
              {(Object.keys(FOLD_DEVICES) as FoldDevice[]).map((d) => `${FOLD_DEVICES[d]} ${Object.keys(folds[d]).length}개`).join(" · ")}
              <span className="text-[var(--muted)]"> — 패널 제목 앞 ▾로 접고 편 것</span>
            </p>
            {foldCount(folds) > 0 ? (
              <form action={clearMyFolds}>
                <SubmitButton variant="secondary">처음대로(회사 처음 값 따르기)</SubmitButton>
              </form>
            ) : (
              <p className="text-[var(--muted)]">지금은 회사 처음 값(설정 › 앱 설정)을 그대로 따릅니다.</p>
            )}
          </div>
        </Card>
        <Card title={t.memory} help={{ kind: "panel", id: "app.memory" }}>
          <DeviceMemory />
        </Card>
      </Panels>
    </>
  );
}
