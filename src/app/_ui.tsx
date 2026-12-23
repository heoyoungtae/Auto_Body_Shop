// 공통 화면 조각. 작업장 태블릿에서 장갑 낀 손으로도 누를 수 있게 버튼·입력 높이를 44px 이상으로 둔다(설계서 4.1).
import { CrumbSet, Crumbs } from "./_crumbs";
import type { ComponentProps, ReactNode } from "react";
import { STATUS_HELP } from "@/modules/help/glossary";
import { FieldHelpOff, HelpButton, type HelpTopic } from "./_help-drawer";
import { FoldButton } from "./_fold";
import { Plate } from "./_plate";
import { PAGE_HELP, type PageHelpKey } from "@/modules/help/pages";

export function ErrorBox({ message }: { message?: string }) {
  if (!message) return null;
  return (
    <p role="alert" className="rounded-md border border-[var(--danger)]/40 bg-[var(--danger-soft)] px-3 py-2.5 text-sm text-[var(--danger)]">
      {message}
    </p>
  );
}

export function Notice({ children }: { children: ReactNode }) {
  return <p className="rounded-md border border-[var(--line)] bg-[var(--surface-2)] px-3 py-2.5 text-sm text-[var(--muted)]">{children}</p>;
}

type ButtonVariant = "primary" | "secondary" | "danger";

export function buttonClass(variant: ButtonVariant = "primary", small = false) {
  const style = {
    primary: "bg-[var(--accent)] text-[var(--accent-fg)] shadow-[var(--shadow)] hover:brightness-110",
    secondary: "border border-[var(--line-strong)] bg-[var(--surface)] shadow-[var(--shadow)] hover:bg-[var(--surface-2)]",
    danger: "border border-[var(--danger)]/50 bg-[var(--surface)] text-[var(--danger)] hover:bg-[var(--danger-soft)]",
  }[variant];
  return `inline-flex ${small ? "h-9 px-3" : "h-11 px-4"} shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-md text-sm font-medium transition disabled:cursor-not-allowed disabled:opacity-50 ${style}`;
}

export function Button({ variant = "primary", small, className = "", ...props }: ComponentProps<"button"> & { variant?: ButtonVariant; /** 한 줄 머리 칸 옆 작은 단추(높이 h-9) */ small?: boolean }) {
  return <button {...props} className={`${buttonClass(variant, small)} ${className}`} />;
}

/** 화면 제목. help 키가 필수라서 도움말 없는 화면은 만들 수 없다. 제목 옆 ? 를 누르면 오른쪽 도움말 창이 열린다 */
export function PageTitle({ children, sub, actions, help, std, crumbs, crumb }: {
  children: ReactNode;
  sub?: ReactNode;
  actions?: ReactNode;
  help: PageHelpKey;
  /** 양식·표준서 번호. 제목 옆 ? 도움말 창 안에 보인다(대표 2026-12-12) */
  std?: string;
  /** 경로에서 메뉴와 이 화면 사이 단계(예: 설비 점검 화면의 '설비 이름'). 예전 '← 목록' 단추 자리를 대신한다(2026-12-03) */
  crumbs?: { label: string; href: string }[];
  /** 경로 맨 끝 이름(없으면 제목 글자) */
  crumb?: string;
}) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-x-4 gap-y-2" data-page-help={help}>
      {/* 제목 칸은 최소 16rem 을 차지한다. 자리가 모자라면 단추 묶음이 아래 줄로 내려가고, 제목이 한 글자씩 세로로 쌓이지 않는다(휴대폰 점검 2026-11-21) */}
      <div className="min-w-0 flex-[1_1_16rem]">
        {/* 태블릿·휴대폰: 머리줄에 자리가 없어 경로를 제목 바로 위 작은 한 줄로(PC 는 머리줄) */}
        <Crumbs inline className="-mt-2 mb-0.5 -ml-1 flex lg:hidden print:hidden" />
        <h1 className="flex items-center gap-2 text-xl font-bold tracking-tight sm:text-2xl">
          <span className="min-w-0 break-keep">
            {children}
            <CrumbSet crumbs={crumbs} label={crumb} />
          </span>
          <HelpButton topic={{ kind: "page", id: help, std }} name={PAGE_HELP[help].title} />
        </h1>
        {/* 양식·표준서 번호(std)는 제목 옆 ? 도움말 창 안에 보인다(대표 2026-12-12 "표준 ? 안으로 넣기") */}
        {sub && <p className="mt-1 text-sm text-[var(--muted)]"><Plate v={sub} /></p>}
      </div>
      {/* 오른쪽 위: 화면 단추 묶음과 목록 인쇄·내려받기 아이콘(조회줄이 패널 밖일 때 ListTools 가 data-page-tools 로 옮겨 그린다) */}
      {/* 한 줄로(대표 2026-12-09 "공간 낭비 없이 한눈에"): PC 는 인쇄·내려받기를 단추 바로 왼쪽, 휴대폰은 단추 오른쪽 */}
      <div className="relative flex flex-wrap items-center justify-end gap-2 max-sm:w-full max-sm:justify-start">
        <div data-page-tools className="no-print flex gap-1.5 empty:hidden max-sm:order-last" />
        {actions && <div className="page-actions flex flex-wrap items-center justify-end gap-2">{actions}</div>}
      </div>
    </div>
  );
}

/** 문서 상태 표시. 손가락을 대거나 마우스를 올리면 뜻을 보여 준다 */
export function StatusBadge({ status }: { status: string }) {
  return (
    <span title={STATUS_HELP[status]} aria-label={`${STATUS_LABEL[status] ?? status}: ${STATUS_HELP[status] ?? ""}`}>
      <Badge tone={STATUS_TONE[status]}>{STATUS_LABEL[status] ?? status}</Badge>
    </span>
  );
}

/** 빈 목록 안내: 무엇이 없고, 무엇을 하면 생기는지 */
export function Empty({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="rounded-md border border-dashed border-[var(--line-strong)] px-3 py-4 text-center text-sm text-[var(--muted)]">
      <p>{children}</p>
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

/** 패널. 제목이 있으면 help 도 넘긴다(제목 옆 ? → 오른쪽 도움말 창). 빠지면 테스트가 실패한다 */
export function Card({ id, title, children, actions, help, wide, fold, foldKey, noFold, afterHelp, fieldsInHelp }: { /** 칸마다 ?를 빼고 칸 도움말을 패널 제목 ? 안에 모은다(대표 2026-12-23) */ fieldsInHelp?: boolean; id?: string; title?: ReactNode; children: ReactNode; actions?: ReactNode; help?: HelpTopic; /** 제목 줄 ? 바로 옆(대표 2026-12-10 부품대기 'n일째') */ afterHelp?: ReactNode; /** Panels 안에서 한 줄을 다 쓰는 넓은 패널(열이 많은 표 등) */ wide?: boolean; /** 이 화면이 정하는 처음 상태(내가 접고 편 것이 이긴다). 없으면 회사 처음 값(설정 › 앱 설정) */ fold?: "open" | "closed"; /** 접은 상태를 기억할 이름(없으면 도움말 패널 id) */ foldKey?: string; /** 접기 ▾를 달지 않음(입력 중 화면의 작은 상자 등) */ noFold?: boolean }) {
  // 모든 패널에 제목 줄 ▾ 접기(대표 2026-12-06 '진행하라'). 이름은 도움말 패널 id 라 제목 글자(건수 등)가 바뀌어도 같다
  // 도움말 id 하나를 여러 패널이 함께 쓰기도 해서(앱 설정의 app.company 등) 기억은 제목 글자(숫자·띄어쓰기 뺌)까지 붙여 가른다.
  // 회사 처음 값은 도움말 id 로 본다
  const ckey = noFold || !title || !help ? undefined : help.kind === "panel" ? help.id : `${help.kind}:${help.id}`;
  const tkey = typeof title === "string" ? title.replace(/[\d\s.,()·:+\-—–|]/g, "").slice(0, 40) : "";
  const fkey = noFold || !title ? undefined : (foldKey ?? (ckey ? `${ckey}${tkey ? `#${tkey}` : ""}` : undefined));
  const btn = fkey ? <FoldButton fkey={fkey} ckey={ckey ?? fkey} code={fold} title={typeof title === "string" ? title : undefined} /> : null;
  return (
    <section id={id} data-wide={wide ? "" : undefined} data-panel-fields={fieldsInHelp ? "" : undefined} className="scroll-mt-20 rounded-lg border border-[var(--line)] bg-[var(--surface)] p-4 shadow-[var(--shadow)]">
      {(title || actions) && (
        <div className="fold-head mb-3 flex flex-wrap items-center justify-between gap-2">
          {title && (
            // ▾ 접기 단추는 제목 앞(대표 2026-12-06 "접기/펼치기 버튼을 패널 제목 앞으로")
            <h2 className="flex items-center gap-1.5 font-semibold">
              {btn}
              {title}
              {help && <HelpButton topic={help} name={typeof title === "string" ? title : "이 패널"} />}
              {afterHelp}
            </h2>
          )}
          {actions}
        </div>
      )}
      {fkey ? <div data-fold-body="">{fieldsInHelp ? <FieldHelpOff>{children}</FieldHelpOff> : children}</div> : fieldsInHelp ? <FieldHelpOff>{children}</FieldHelpOff> : children}
    </section>
  );
}

/**
 * 패널 여러 개를 화면 폭에 맞춰 나란히 놓는 틀(대표 지시 2026-12-01 "화면 크기 변화에도 공간을 낭비하지 않게", "패널 배치로 빈 공간이 생기지 않게").
 * 열 수를 화면마다 정하지 않는다. 틀의 폭에 따라 패널 최소 폭(min, 기본 24rem)이 들어가는 만큼 열이 저절로 생기고(휴대폰 1열 → PC 2~4열),
 * _panel-pack.tsx 가 패널을 벽돌 쌓듯 붙여 짧은 패널 아래가 비지 않는다. 패널은 위에서부터 순서대로 놓고, 넓게 써야 할 패널은 Card wide.
 */
export function Panels({ children, min = "24rem", className = "" }: { children: ReactNode; /** 패널 하나의 최소 폭 */ min?: string; className?: string }) {
  return (
    <div data-pack="" className={`panels grid gap-4 ${className}`} style={{ ["--panel-min" as string]: min }}>
      {children}
    </div>
  );
}

export function Badge({ children, tone = "neutral" }: { children: ReactNode; tone?: "neutral" | "ok" | "warn" | "danger" | "accent" }) {
  const c = {
    neutral: "bg-[var(--surface-2)] text-[var(--muted)]",
    ok: "bg-[var(--ok-soft)] text-[var(--ok)]",
    warn: "bg-[var(--warn-soft)] text-[var(--warn)]",
    danger: "bg-[var(--danger-soft)] text-[var(--danger)]",
    accent: "bg-[var(--accent-soft)] text-[var(--accent)]",
  }[tone];
  return <span className={`inline-flex items-center rounded px-1.5 py-0.5 text-xs font-medium ${c}`}>{children}</span>;
}

export const STATUS_LABEL: Record<string, string> = {
  draft: "임시저장",
  in_progress: "결재중",
  rejected: "반려",
  confirmed: "확정",
  checked: "확인완료",
  cancelled: "취소됨",
  discarded: "폐기",
};

export const STATUS_TONE: Record<string, "neutral" | "ok" | "warn" | "danger" | "accent"> = {
  draft: "neutral",
  in_progress: "accent",
  rejected: "danger",
  confirmed: "ok",
  checked: "ok",
  cancelled: "warn",
  discarded: "neutral",
};

export const fmtTime = (d: Date | string | null | undefined) =>
  d ? new Date(d).toLocaleString("ko-KR", { timeZone: "Asia/Seoul", year: "2-digit", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }) : "";
