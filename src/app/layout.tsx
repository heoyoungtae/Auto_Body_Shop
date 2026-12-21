import type { Metadata, Viewport } from "next";
import Link from "@/app/_link";
import { cookies, headers } from "next/headers";
import { getDb } from "@/db/runtime";
import { isTabletOnly, ROLE_LABEL } from "@/modules/auth/roles";
import { unreadCount } from "@/modules/platform/notify";
import { currentUser } from "./_lib/session";
import { logoutAction } from "./login/actions";
import { Suspense } from "react";
import { BranchPicker } from "./_branch/picker";
import { HelpProvider } from "./_help-drawer";
import { TableCards } from "./_table-cards";
import { TipPlace } from "./_tip-place";
import { Pickers } from "./_pickers";
import { PanelPack } from "./_panel-pack";
import { VersionWatch } from "./_version-watch";
import { AppAlerts } from "./_app-alerts";
import { Shortcuts } from "./_shortcuts";
import { HomeLink, MyMenu } from "./my/my-nav";
import { BackButton } from "./_back-button";
import { COLLAPSE_COOKIE } from "./_menu";
import { FoldProvider } from "./_fold";
import { EMPTY_FOLDS, FOLD_DEVICE_COOKIE, loadUserFolds } from "@/modules/platform/panel-fold";
import { MenuButton, NavProvider, Sidebar, SidebarToggle } from "./_sidebar";
import { LiveAll } from "./_live";
import { Crumbs } from "./_crumbs";
import { LeaveGuard } from "./_leave-guard";
import { DeleteGuard } from "./_delete-guard";
import { DropFiles } from "./_drop-files";
import { effectiveUi, htmlAttrs, loadAppLook, loadUserUi, parseDeviceUi, SHARED_DEVICE_COOKIE, UI_DEVICE_COOKIE } from "@/modules/platform/app-look";
import { QuickLook } from "./_look";
import { IdleLock, LockButton } from "./_lock";
import { KeepAwake } from "./_keep-awake";
import { brandSize, brandUrl, loadBrand } from "@/modules/platform/brand-assets";
import { hiddenHrefs } from "@/modules/platform/features";
import { can } from "@/modules/auth/permissions";
import { techbayWatchBadge } from "@/modules/partner/service";
import { loadMenuFav, loadMenuUse } from "@/modules/platform/menu-fav";
import { MethodsInit } from "./_methods";
import { loadMethods } from "@/modules/repair/method-store";
import { loadPolicy } from "@/modules/platform/policy";
import { DEFAULT_METHODS } from "@/modules/repair/method-reg";
import { standbyHost } from "@/modules/platform/server-standby";
import { ServerDown } from "./_server-down";
import "./globals.css";

export async function generateMetadata(): Promise<Metadata> {
  // 파비콘·아이폰 홈 화면 아이콘은 설정 › 로고·앱 아이콘에 올린 그림(없으면 앱 기본 그림). 설치 정보는 app/manifest.ts
  const db = await getDb();
  // 앱 이름·짧은 이름은 설정 › 앱 설정(회사 전체)
  const [brand, look] = await Promise.all([loadBrand(db), loadAppLook(db)]);
  const APP_NAME = look.name;
  const APP_SHORT_NAME = look.shortName;
  return {
    // 화면마다 제목을 주면 탭에 '화면 제목 · 제이모터스'로 보인다
    title: { default: APP_NAME, template: `%s · ${APP_SHORT_NAME}` },
    applicationName: APP_NAME,
    description: "사내 표준서에 따라 상담부터 출고, 설비·품질까지 관리하는 차체 외관 수리(찌그러짐·긁힘·도장) 공업사 업무 앱",
    icons: {
      icon: [{ url: "/favicon.ico", sizes: "48x48" }, { url: brandUrl(brand, "small-icon"), type: "image/png" }],
      apple: brand["app-icon"] ? brandUrl(brand, "app-icon") : "/icons/apple-180.png",
    },
    // 아이폰 '홈 화면에 추가' 때 아이콘 밑 이름
    appleWebApp: { capable: true, title: APP_SHORT_NAME, statusBarStyle: "default" },
  };
}

/** 설치된 앱 상태줄 색은 설정 › 앱 설정(회사 전체) */
export async function generateViewport(): Promise<Viewport> {
  const look = await loadAppLook(await getDb());
  return { width: "device-width", initialScale: 1, themeColor: look.themeColor };
}

/** 화면은 브라우저 폭을 다 쓴다(대표 지시 2026-11-08). 메뉴는 왼쪽, 도움말 창은 오른쪽 */
/** 머리줄 아이콘(선 그림 하나) */
const Icon = ({ d }: { d: string }) => (
  <svg aria-hidden viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
    <path d={d} />
  </svg>
);

const hostOf = (u: string | undefined) => {
  try {
    return new URL(u ?? "").hostname;
  } catch {
    return "";
  }
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // 홈페이지 화면(jmotors.co.kr, /site)은 자기 머리줄·바닥줄을 쓴다(app/site/layout.tsx). 직원 머리줄·메뉴는 그리지 않는다
  if ((await headers()).get("x-site") === "1")
    return (
      <html lang="ko">
        <body className="min-h-screen">
          <HelpProvider>{children}</HelpProvider>
          {/* 지우기·빼기·취소는 확인 창을 거친다(대표 원칙 2026-12-11) */}
          <DeleteGuard />
          {/* 파일 칸은 어디서나 끌어 놓기(대표 원칙 2026-12-15) */}
          <DropFiles />
          <VersionWatch />
        </body>
      </html>
    );
  const me = await currentUser();
  // 새 비밀번호를 정하기 전(임시 비밀번호로 들어옴)에는 메뉴·알림을 보이지 않는다
  const user = me?.mustChangePassword && !isTabletOnly(me.roles) ? null : me;
  // 작업장 태블릿 계정(대표 2026-12-11): 메뉴·자리 비우기 잠금 없이 태블릿 화면만(이름 풀림이 대신함)
  const tabletOnly = !!user && isTabletOnly(user.roles);
  const db = await getDb();
  const [unread, brand, hidden, tbBadge, look, mine, menuFav, menuUse, folds] = await Promise.all([
    user ? unreadCount(db, user.id) : 0,
    loadBrand(db),
    user ? hiddenHrefs(db) : Promise.resolve([] as string[]),
    // 테크베이 상품화 접수 감시(대표 2026-12-03): 새로 들어와 아직 안 불러온 건수
    user && can(user, "portal.order") ? techbayWatchBadge(db).catch(() => null) : Promise.resolve(null),
    loadAppLook(db),
    user ? loadUserUi(db, user.id) : Promise.resolve(null),
    // ☆ 자주 쓰는 메뉴는 내 계정에(대표 2026-12-05). 실패해도 메뉴는 그린다
    user ? loadMenuFav(db, user.id).catch(() => null) : Promise.resolve(null),
    // 메뉴 열어 본 횟수(☆ 빈도순 차례, 대표 2026-12-05)
    user ? loadMenuUse(db, user.id).catch(() => ({})) : Promise.resolve({}),
    // 내가 접고 편 패널(대표 2026-12-06). 실패해도 화면은 그린다
    user ? loadUserFolds(db, user.id).catch(() => EMPTY_FOLDS) : Promise.resolve(EMPTY_FOLDS),
  ]);
  // 쓰는 수리 방법(설정 › 견적 기준 › 수리 방법): 서버 값도 이때 새로 채운다
  const methods = await loadMethods(db).catch(() => DEFAULT_METHODS);
  // 차 그림을 차 색으로(설정 정책값 repair.map_car_color, 대표 2026-12-16). 실패하면 흰 바탕 그대로
  const carPol = await loadPolicy(db).catch(() => null);
  const carPaint = carPol?.["repair.map_car_color"] === 1;
  // 인쇄에도 차 색(설정 repair.map_car_color_print, 대표 2026-12-16)
  const carPaintPrint = carPaint && carPol?.["repair.map_car_color_print"] === 1;
  const counts: Record<string, number | "!"> = tbBadge != null ? { "/portal-orders?src=requested": tbBadge } : {};
  const [logoW, logoH] = brandSize(brand, "logo-light");
  // PC 사이드 메뉴 접음(로고 왼쪽 단추). 서버가 처음부터 접힌 채로 그려 깜빡이지 않게 쿠키로 기억
  const jar = await cookies();
  const collapsed = jar.get(COLLAPSE_COOKIE)?.value === "1";
  // 화면 모양(앱 설정): 이 기기만 다르게 > 내 설정 > 회사 처음 값. 서버가 처음부터 그 모양으로 그려 깜빡이지 않는다
  const ui = effectiveUi(look, mine, user ? parseDeviceUi(jar.get(UI_DEVICE_COOKIE)?.value) : null);
  const { style: accStyle, ...uiAttrs } = htmlAttrs(ui, look.accent);
  const APP_NAME = look.name;
  return (
    <html lang="ko" {...uiAttrs} data-car-paint={carPaint ? "" : undefined} data-car-paint-print={carPaintPrint ? "" : undefined} style={accStyle as React.CSSProperties | undefined}>
      <body className="min-h-screen">
        <MethodsInit cfg={methods} />
        <HelpProvider>
          <FoldProvider company={look.panels} folds={folds} device={jar.get(FOLD_DEVICE_COOKIE)?.value === "mobile" ? "mobile" : "pc"} signedIn={!!user}>
          <NavProvider collapsed={collapsed} roles={user?.roles ?? []} hidden={hidden}>
            <header id="site-header" className="sticky top-0 z-20 border-b border-[var(--line)] bg-[var(--surface)]">
              <div className="flex min-h-14 items-center gap-2 px-2 sm:px-4">
                {/* 아이폰 홈 화면 앱에서만 ← (그 앱엔 뒤로 단추가 없다, 대표 2026-12-12) */}
                <BackButton staff={!!user} />
                {/* 직원은 사이드 메뉴, 손님(내 차 수첩)은 내 차 수첩 옆 메뉴 */}
                {user ? (
                  <>
                    <MenuButton />
                    <SidebarToggle />
                  </>
                ) : (
                  <MyMenu />
                )}
                <HomeLink staff={!!user} className="flex min-w-0 shrink items-center" title={APP_NAME}>
                  {/* 가로 로고(대표 지시 2026-11-21). 어두운 화면이면 어두운 화면용 로고.
                      좁은 휴대폰에서는 남는 폭만큼만 줄어들어 오른쪽 알림·도움말·계정 단추와 겹치지 않는다(2026-12-01) */}
                  {/* 밝기는 앱 설정을 따르므로(기기 설정만 보는 <picture media> 대신) 두 장을 두고 CSS 로 하나만 보인다 */}
                  <span className="block min-w-0">
                    {/* eslint-disable-next-line @next/next/no-img-element -- 설정에서 올린 그림을 그대로 쓴다 */}
                    <img src={brandUrl(brand, "logo-light")} alt={APP_NAME} width={logoW} height={logoH} className="only-light h-8 w-auto max-w-full object-contain object-left sm:h-10" />
                    {/* eslint-disable-next-line @next/next/no-img-element -- 설정에서 올린 그림을 그대로 쓴다 */}
                    <img src={brandUrl(brand, "logo-dark")} alt={APP_NAME} width={logoW} height={logoH} className="only-dark h-8 w-auto max-w-full object-contain object-left sm:h-10" />
                  </span>
                </HomeLink>
                {user && (user.branches?.length ?? 0) > 1 && (
                  <Suspense>
                    <BranchPicker branches={user.branches!} current={user.branchId!} view={user.viewBranchId ?? null} allBranches={!!user.allBranches} />
                  </Suspense>
                )}
                {/* 경로: 홈부터 지금 화면까지(PC). 태블릿·휴대폰은 화면 제목 위(PageTitle) */}
                {user && (
                  <Suspense>
                    <Crumbs className="ml-1 hidden flex-1 border-l border-[var(--line)] pl-2 lg:flex" />
                  </Suspense>
                )}
                {user && (
                  <div className="ml-auto flex shrink-0 items-center gap-0.5 whitespace-nowrap text-sm sm:gap-1">
                    <Link href="/notifications" className="relative inline-flex size-11 items-center justify-center rounded-md hover:bg-[var(--surface-2)]" aria-label={`알림 ${unread}건`} title="알림">
                      <Icon d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.94 1.94 0 0 0 3.4 0" />
                      {unread > 0 && (
                        <span className="pointer-events-none absolute top-0.5 right-0.5 min-w-5 rounded-full bg-[var(--danger)] px-1 text-center text-[11px] leading-5 font-semibold tabular-nums text-white ring-2 ring-[var(--surface)]">{unread > 99 ? "99+" : unread}</span>
                      )}
                    </Link>
                    <Link href="/help" className="inline-flex size-11 items-center justify-center rounded-md hover:bg-[var(--surface-2)]" aria-label="도움말 센터" title="도움말 센터">
                      <Icon d="M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3M12 17h.01" />
                    </Link>
                    {/* 이름·역할·내 계정·로그아웃은 한 메뉴로 */}
                    <details className="relative">
                      <summary className="flex h-11 min-w-11 list-none items-center justify-center gap-2 rounded-md px-1.5 sm:px-2 hover:bg-[var(--surface-2)] [&::-webkit-details-marker]:hidden" aria-label="내 계정 메뉴">
                        <span aria-hidden className="inline-flex size-8 items-center justify-center rounded-full bg-[var(--accent-soft)] font-semibold text-[var(--accent)]">
                          {user.name.slice(0, 1)}
                        </span>
                        <span className="hidden text-left leading-tight sm:block">
                          <span className="block font-medium">{user.name}</span>
                          <span className="block text-xs text-[var(--muted)]">{user.roles.map((r) => ROLE_LABEL[r]).join("·")}</span>
                        </span>
                      </summary>
                      <div className="absolute right-0 z-40 mt-1 w-60 rounded-lg border border-[var(--line)] bg-[var(--surface)] p-1 shadow-[var(--shadow-lg)]">
                        <p className="px-3 py-2 text-xs text-[var(--muted)] sm:hidden">
                          {user.name} · {user.roles.map((r) => ROLE_LABEL[r]).join("·")}
                        </p>
                        {/* 화면 모양 빠른 단추(앱 설정 2026-12-04): 머리줄 자리는 늘리지 않고 이 메뉴 안에 */}
                        <QuickLook ui={ui} />
                        <Link href="/account/app-settings" className="mt-1 block rounded-md px-3 py-2.5 hover:bg-[var(--surface-2)]">
                          ⚙ 앱 설정
                        </Link>
                        <Link href="/account" className="block rounded-md px-3 py-2.5 hover:bg-[var(--surface-2)]">
                          👤 내 계정·비밀번호
                        </Link>
                        {/* 잠그기는 로그아웃 바로 위(대표 2026-12-04 "로그아웃 나오는 곳에 잠금이 같이") */}
                        <LockButton />
                        <form action={logoutAction}>
                          <button className="w-full rounded-md px-3 py-2.5 text-left text-[var(--danger)] hover:bg-[var(--danger-soft)]">로그아웃</button>
                        </form>
                      </div>
                    </details>
                  </div>
                )}
              </div>
            </header>
            <div className="flex">
              {user && !tabletOnly && <Sidebar roles={user.roles} unread={unread} hidden={hidden} counts={counts} savedFav={menuFav} menuUse={menuUse} menuRules={look.menu} />}
              <main className="min-w-0 flex-1 px-4 py-6 lg:px-6">{children}</main>
            </div>
            {/* 새 알림: 홈 화면 앱 첫 실행 때 알림 받기 묻기, 열려 있을 때 클랙슨 소리(대표 지시 2026-11-21) */}
            {user && <AppAlerts unread={unread} hornDefault={look.install.horn} askPush={look.install.askPush} />}
            {/* 서버 연결이 끊기면 안내·기다린 시간(대표 2026-12-22). 대표에게만 대기 서버 화면 단추 */}
            <ServerDown standby={user?.roles.includes("owner") && standbyHost(hostOf(process.env.APP_URL)) ? `https://${standbyHost(hostOf(process.env.APP_URL))}` : ""} />
            {user && <Shortcuts />}
            {user && <KeepAwake />}
            {user && !tabletOnly && (
              <IdleLock
                minutes={{ pc: look.lock.pcMin, mobile: look.lock.mobileMin, phone: look.lock.phoneMin, shared: look.lock.sharedMin }}
                shared={jar.get(SHARED_DEVICE_COOKIE)?.value === "1"}
                name={user.name}
                role={user.roles.map((r) => ROLE_LABEL[r]).join("·")}
                hasPin={!!user.hasPin}
                method={look.lock.method}
                text={look.lock.text}
              />
            )}
            {/* 저장하지 않은 내용이 있으면 다른 화면으로 가기 전에 묻는다(대표 지시 2026-12-03) */}
            {user && <LeaveGuard />}
            {/* 앱 전체 실시간 반영(대표 2026-12-12): 다른 기기에서 바꾼 것이 이 화면에 바로(목록은 바뀐 줄만, 고치던 칸은 그대로) */}
            {user && !tabletOnly && <LiveAll on={look.live.on} backupSec={look.live.backupSec} />}
            {/* 지우기·빼기·취소는 앱 전체에서 확인 창을 거친다(대표 원칙 2026-12-11). 손님(내 차 수첩) 화면도 */}
            <DeleteGuard />
            {/* 파일 칸은 어디서나 끌어 놓기(대표 원칙 2026-12-15) */}
            <DropFiles />
            <TableCards />
            <TipPlace />
            {/* 고르기 칸 목록·날짜 달력·시각 목록을 앱 모양으로(대표 2026-12-10) */}
            <Pickers />
            <PanelPack />
            {/* 새 버전 알림·자동 새로고침(직원·손님 모두, 대표 2026-12-02) */}
            <VersionWatch />
          </NavProvider>
          </FoldProvider>
        </HelpProvider>
      </body>
    </html>
  );
}
