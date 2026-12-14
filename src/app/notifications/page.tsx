// 알림(내 업무 › 알림). 대표 2026-12-07 '진행': 읽음 거르기·찾기 칸(치는 대로)·분류·중요도·줄마다 ●/○·날짜 묶음·누르면 읽음.
// 분류·중요도는 알림 표에 적지 않고 설정 › 알림 기준으로 볼 때마다 나눈다(기준을 고치면 지난 알림에도 맞음).
import Link from "@/app/_link";
import { getDb } from "@/db/runtime";
import { classifyNotice } from "@/modules/platform/notify-basis";
import { loadNotifyBasis } from "@/modules/platform/notify-basis-store";
import { listNotifications, NOTICE_LIST_MAX, tidyLatest } from "@/modules/platform/notify";
import { requireUser } from "../_lib/session";
import { Empty, PageTitle } from "../_ui";
import { readAllAction } from "./actions";
import { NoticeList, type NoticeItem } from "./notice-list";

export default async function NotificationsPage() {
  const user = await requireUser();
  const db = await getDb();
  await tidyLatest(db, user.id);
  const [notes, basis] = await Promise.all([listNotifications(db, user.id), loadNotifyBasis(db)]);
  const items: NoticeItem[] = notes.map((n) => {
    const c = classifyNotice(n, basis);
    return { id: n.id, title: n.title, link: !!n.link, read: !!n.readAt, at: n.createdAt.toISOString(), kind: c.kind, level: c.level };
  });
  const kinds = [...basis.kinds.map((k) => ({ key: k.key, label: k.label })), { key: "etc", label: "기타" }];
  const iconBtn = "inline-flex size-9 items-center justify-center rounded-md border border-[var(--line-strong)] text-lg hover:bg-[var(--surface-2)]";
  const tools = (
    <>
      <form action={readAllAction}>
        <button type="submit" className={`${iconBtn} text-sm font-bold tracking-tighter`} title="모두 읽음" aria-label="모두 읽음">
          ✓✓
        </button>
      </form>
      <Link href="/account/app-settings" className={iconBtn} title="이 기기 알림·소리 설정(앱 설정)" aria-label="이 기기 알림·소리 설정">
        ⚙
      </Link>
    </>
  );
  return (
    <>
      {/* 이 기기 알림·클랙슨 소리 켜고 끄기는 앱 설정 › 내 설정(2026-12-04). 분류·중요도 기준은 설정 › 알림 기준 */}
      <PageTitle help="notifications">알림</PageTitle>
      {items.length === 0 ? (
        <Empty action={<div className="flex justify-center gap-1.5">{tools}</div>}>알림이 없습니다. 결재 차례가 오거나 내 문서가 반려·확정되면 여기에 쌓입니다.</Empty>
      ) : (
        <NoticeList items={items} kinds={kinds} max={NOTICE_LIST_MAX} tools={tools} />
      )}
    </>
  );
}
