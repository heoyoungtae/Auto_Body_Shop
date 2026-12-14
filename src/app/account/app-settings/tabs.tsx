// 앱 설정 탭 줄(대표 2026-12-04): 내 설정(누구나) · 회사 전체 · 로고·앱 아이콘(대표가 고침).
import Link from "@/app/_link";

const TABS = [
  { k: "mine", href: "/account/app-settings", label: "내 설정" },
  { k: "company", href: "/settings/app-settings", label: "회사 전체 🔒" },
  { k: "brand", href: "/settings/brand", label: "로고·앱 아이콘 🔒" },
] as const;

export function AppTabs({ on }: { on: (typeof TABS)[number]["k"] }) {
  return (
    <nav className="no-print mb-4 flex gap-1 overflow-x-auto border-b border-[var(--line)]" aria-label="앱 설정 탭">
      {TABS.map((t) => (
        <Link
          key={t.k}
          href={t.href}
          aria-current={t.k === on ? "page" : undefined}
          className={`-mb-px border-b-2 px-3 py-2 text-sm whitespace-nowrap ${t.k === on ? "border-[var(--accent)] font-medium text-[var(--accent)]" : "border-transparent text-[var(--muted)] hover:text-[var(--fg)]"}`}
        >
          {t.label}
        </Link>
      ))}
    </nav>
  );
}
