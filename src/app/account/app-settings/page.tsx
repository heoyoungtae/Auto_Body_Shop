// 앱 설정 › 내 설정(대표 2026-12-04 '제안대로'): 화면 모양(내 계정)·이 기기 알림·소리·앱으로 쓰기·이 기기가 기억해 둔 것.
// 회사 전체(앱 이름·색·직원 처음 값)는 설정 › 앱 설정(/settings/app-settings), 업무 규칙은 설정 › 규칙 한눈에.
import Link from "next/link";
import { cookies } from "next/headers";
import { getDb } from "@/db/runtime";
import { effectiveUi, loadAppLook, loadUserUi, parseDeviceUi, UI_DEVICE_COOKIE } from "@/modules/platform/app-look";
import { requireUser } from "../../_lib/session";
import { DeviceAlerts } from "../../_app-alerts";
import { LookPicker } from "../../_look";
import { Badge, Card, PageTitle, Panels } from "../../_ui";
import { AppTabs } from "./tabs";
import { DeviceMemory, InstallCard } from "./device";

export const metadata = { title: "앱 설정" };

const Where = ({ device }: { device?: boolean }) => (device ? <Badge>이 기기에만 저장</Badge> : <Badge tone="accent">내 계정에 저장</Badge>);

export default async function MyAppSettingsPage() {
  const user = await requireUser();
  const db = await getDb();
  const [look, mine] = await Promise.all([loadAppLook(db), loadUserUi(db, user.id)]);
  const device = parseDeviceUi((await cookies()).get(UI_DEVICE_COOKIE)?.value);
  const ui = effectiveUi(look, mine, device);
  const t = {
    look: <>🎨 화면 모양 <Where device={!!device} /></>,
    alerts: <>🔔 이 기기 알림·소리 <Where device /></>,
    install: <>📱 앱으로 쓰기 <Where device /></>,
    memory: <>🧠 이 기기가 기억해 둔 것 <Where device /></>,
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
        <Card title={t.install} help={{ kind: "panel", id: "app.install" }}>
          <InstallCard appName={look.shortName} />
        </Card>
        <Card title={t.memory} help={{ kind: "panel", id: "app.memory" }}>
          <DeviceMemory />
        </Card>
      </Panels>
    </>
  );
}
