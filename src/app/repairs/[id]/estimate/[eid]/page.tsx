import { Plate } from "@/app/_plate";
import { carText } from "@/modules/customer/generations";
import { redirectIfGone } from "./_gone";
import { damageTags, lineLabeler } from "@/modules/repair/item-link";
import { REWORK_MODES, warrantyLoss, type Rework } from "@/modules/repair/rework-rules";
import { lineWarrantyAction } from "../../../rework-actions";
import { linkOpts, shapeWordsOf, techbayOrderOfRo } from "@/modules/repair/item-link-store";
import { can } from "@/modules/auth/permissions";
import { PrintLink } from "../../../../_print-link";
import { branchShopInfo } from "@/modules/platform/branch";
import Link from "@/app/_link";
import { ColorDot } from "@/app/_color-dot";
import { getDb } from "@/db/runtime";
import { supplier } from "@/db/schema";
import { inArray } from "drizzle-orm";
import { supTail } from "../../../../stock/supplier-match";
import { SUPPLIER_STATUS } from "@/modules/purchase/rules";
import { resolveApprover } from "@/modules/platform/delegation";
import { rolesOf } from "@/modules/approval/line";
import { ROLE_LABEL } from "@/modules/auth/roles";
import { shopMissing } from "@/modules/platform/shop";
import {
  dropUnchangedRevisions,
  getEstimate,
  listEstimates,
  rerateHint,
  revisionState,
} from "@/modules/repair/estimate";
import {
  partnerDefs,
  ratesForEstimate,
  type RateCtx,
} from "@/modules/repair/partner-rate";
import { ORIGINS, partnerWon } from "@/modules/repair/partner-rate-rules";
import { aosLinesTotal, loadAosEstimate } from "@/modules/repair/aos-estimate";
import { aosEnabled } from "@/modules/repair/insurers";
import { SheetFile } from "../../../../money/bank/sheet-file";
import { listDamage, listDamagePhotos } from "@/modules/repair/service";
import { EstimateMap } from "../../../estimate-map";
import { PartPicker } from "../../../part-picker";
import { carOf } from "@/modules/repair/body-map";
import { loadSubParts, subPartsOf } from "@/modules/repair/sub-parts";
import { loadAliases } from "@/modules/repair/sub-names";
import type { Aliases } from "@/modules/repair/sub-alias";
import { AliasHint } from "../../../alias-hint";
import {
  ESTIMATE_KIND,
  ESTIMATE_STATUS_LABEL,
  estimateIssues,
  LINE_CATEGORIES,
  PART_CODES,
  PARTNER_CHANNELS,
  totals,
} from "@/modules/repair/estimate-rules";
import {
  fmtMinutes,
  gradeWon,
  laborWon,
  lineNameOf,
  PAINT_GRADES,
  usesGradeCoef,
  type PaintGrade,
} from "@/modules/repair/labor";
import { laborCatalog } from "@/modules/repair/labor-store";
import { LaborPick, type PickItem } from "../../../labor-pick";
import { PartPick } from "../../../part-pick";
import {
  carLabel,
  carOfRo,
  estimatePartList,
  lastQuickDefaults,
  PART_SOURCES,
  type EstPartOpt,
} from "@/modules/purchase/car-part";
import { supplierOptions } from "@/modules/purchase/supplier";
import { loadPolicy, reqCut } from "@/modules/platform/policy";
import type { SupOpt } from "../../../../stock/supplier-picker";
import { AssistForm } from "../../../../_assist";
import { headInfoOf, rscFillsOf, staleText } from "@/modules/repair/estimate-head";
import { HelpButton } from "../../../../_help-drawer";
import {
  CheckGroup,
  DateField,
  InlineDate,
  InlineMemo,
  InlineSelect,
  MiniSelect,
  NumberField,
  RadioRow,
  SelectField,
  TextAreaField,
  TextField,
} from "../../../../_input";
import { koMoney } from "../../../../_format";
import { SubmitButton } from "../../../../_submit";
import { requireUser } from "../../../../_lib/session";
import {
  Badge,
  buttonClass,
  Card,
  ErrorBox,
  Notice,
  PageTitle,
  fmtTime,
} from "../../../../_ui";
import { estimateAction } from "../../../actions";
import { SignaturePad } from "../../../signature-pad";
import {
  approvalMethodLabel,
  partnerApproveOn,
} from "@/modules/repair/estimate-approval";
import { approvalGroups } from "@/modules/repair/estimate-rules";
import { seoulDate } from "@/modules/platform/time";
import { freshFor, freshForMany } from "@/modules/platform/fresh";
import { AmountChecklist } from "../../../../_input";
import { type ApprovalZone, ApprovalMap } from "../../../approval-map";
import { approvalZones, damageFills } from "../../../damage-map";
import { compileRules } from "@/modules/partner/techbay-rule-set";
import { loadRules } from "@/modules/partner/techbay-check";
import {
  damageLabel,
  lineDamageIssues,
  lineDamageNotices,
  lineMismatches,
  mismatchMsg,
  reqMismatchesAll,
  partsInLine,
  type LineMismatch,
} from "@/modules/repair/line-damage";
import { partName } from "@/modules/repair/rules";
import { partLikeLines, partLikeMsg } from "@/modules/repair/line-kind";
import {
  canRecategorize,
  categoryOptions,
} from "@/modules/repair/line-recategorize";
import { recategorizeAction } from "../../../recategorize-actions";
import { BODY_PARTS } from "@/modules/repair/body-map";
import { sheetWonOf, tierWonText } from "@/modules/repair/sheet-grade-rules";
import { SheetGradePick } from "../../../sheet-grade-pick";
import { sideText } from "@/modules/repair/side-words";
import { countText, textKey } from "@/modules/learn/classify-learn";
import {
  type EstTpl,
  learnedCategory,
  loadLearn,
  pickEst,
  pickFrom,
  tplKey,
} from "@/modules/learn/classify-learn-store";
import { loadBasis } from "@/modules/repair/estimate-basis-store";
import { autoLineDiff } from "@/modules/repair/estimate";
import { dropFromEstimateAction } from "../../../../settings/estimate-rules/new/actions";
import { ruleCategory } from "@/modules/repair/line-recategorize";
import { LEARNED_NOTE, normCategory } from "@/modules/repair/estimate-rules";
import { josa } from "@/modules/platform/josa";
import { subsByDamage } from "@/modules/repair/detach-subs";
import { pinSubsOf } from "../../../damage-map";

type Est = Awaited<ReturnType<typeof getEstimate>>;
type Dmg = Awaited<ReturnType<typeof listDamage>>[number];

/** 부위 번호 고르기 목록(진단 번호 + 그 밖의 작업) */
const damageOpts = (damages: Dmg[], none = "") => [
  { value: none, label: "그 밖의 작업(번호 없음)" },
  ...damages.map((d) => ({ value: d.id, label: damageLabel(d) })),
];
/** '다른 번호 고르기' 칸에서 '그 밖의 작업'의 값(빈 값은 '고르지 않음'이라서) */
const NO_DAMAGE = "none";

/**
 * 고르기 칸 옆 작은 아이콘 단추(대표 2026-12-03 '이 번호로 바꾸기 대신 체크 아이콘').
 * 아직 고르지 않았으면(required 칸이 비어 :invalid) 흐리게 막힌다(globals.css .pick-ok)
 */
function ApplyButton({ label }: { label: string }) {
  // '적용' 단추(대표 2026-12-03). 높이는 드롭다운과 같은 h-11, 드롭다운과 같은 높이에 맞춰 선다
  return (
    <button
      type="submit"
      title={label}
      aria-label={label}
      className={`pick-btn ${buttonClass("primary")} px-3! sm:self-center!`}
    >
      {/* 휴대폰은 ✓ 아이콘으로 자리를 줄인다(대표 2026-12-04 '지저분하다') */}
      <span aria-hidden className="max-sm:hidden">
        적용
      </span>
      <span aria-hidden className="text-lg leading-none sm:hidden">
        ✓
      </span>
    </button>
  );
}

/**
 * 줄의 항목 구분(도장·판금·탈부착 …). 누르면 아래에 고르기 칸과 '적용'이 열린다(대표 2026-12-04 "항목 구분 고치는 것은 어디?").
 * 금액은 그대로 두고 구분만 바꾼다(recategorizeLines, 정비명세서 항목별 금액에도 반영). 부품 줄은 바꾸지 않는다
 */
function CategoryPick({
  l,
  roId,
  eid,
  can: ok,
}: {
  l: { id: string; category: string };
  roId: string;
  eid: string;
  can: boolean;
}) {
  const label =
    LINE_CATEGORIES[l.category as keyof typeof LINE_CATEGORIES] ?? l.category;
  if (!ok || l.category === "part")
    return <span className="font-medium">{label}</span>;
  return (
    <details className="inline [&[open]]:block">
      <summary
        className="inline cursor-pointer list-none font-medium underline decoration-dotted underline-offset-4 hover:text-[var(--accent)] [&::-webkit-details-marker]:hidden"
        data-tip="항목 구분 바꾸기(금액은 그대로)"
      >
        {label}
      </summary>
      {/* 표 칸이 크게 늘지 않게 작은 고르기 칸 + 적용 한 줄(대표 '공간 낭비' 싫어함) */}
      <form
        action={recategorizeAction}
        className="pick-ok mt-1 flex items-center gap-1 text-[var(--fg)]"
      >
        <input
          type="hidden"
          name="back"
          value={`/repairs/${roId}/estimate/${eid}`}
        />
        <input type="hidden" name="ln" value={l.id} />
        <MiniSelect
          help="est.category"
          name={`cat_${l.id}`}
          required
          placeholder="고르기"
          options={categoryOptions(false).filter((o) => o.value !== l.category)}
        />
        <button
          type="submit"
          title="이 구분으로 바꾸기(금액은 그대로)"
          aria-label="이 구분으로 바꾸기"
          className={`pick-btn ${buttonClass("primary")} h-9! min-h-0! px-2.5! text-sm`}
        >
          <span aria-hidden className="max-sm:hidden">
            적용
          </span>
          <span aria-hidden className="text-base leading-none sm:hidden">
            ✓
          </span>
        </button>
      </form>
    </details>
  );
}

/** 칸 상자와 '적용'을 한 줄로 맞춘다(넓은 화면은 드롭다운과 같은 높이에 가운데 맞춤). 안의 양식은 display: contents */
function PickGrid({ children }: { children: React.ReactNode }) {
  return (
    <div className="mt-1 grid grid-cols-[minmax(0,max-content)_auto] items-end justify-start gap-1.5 sm:grid-cols-[18.5rem_auto] sm:items-center">
      {children}
    </div>
  );
}

/**
 * ▲▼ 같은 번호 안에서 순서 바꾸기(대표 2026-12-03). 표 맨 앞 칸에 위아래로 늘 둘 다 두고,
 * 묶음 첫 줄의 ▲·끝 줄의 ▼(한 줄뿐인 번호는 둘 다)는 흐리게 막는다. 견적서·작업자용 견적표가 이 순서로 나온다
 */
function LineOrder({
  lineId,
  roId,
  eid,
  up,
  down,
}: {
  lineId: string;
  roId: string;
  eid: string;
  up: boolean;
  down: boolean;
}) {
  const btn = (dir: "up" | "down", on: boolean) => (
    <form
      action={estimateAction}
      data-tip={
        on
          ? dir === "up"
            ? "같은 번호 안에서 위로 옮기기"
            : "같은 번호 안에서 아래로 옮기기"
          : dir === "up"
            ? "이 번호의 첫 줄이라 위로 못 옮깁니다"
            : "이 번호의 끝 줄이라 아래로 못 옮깁니다"
      }
    >
      <Hidden roId={roId} id={eid} intent="lineOrder" />
      <input type="hidden" name="lineId" value={lineId} />
      <input type="hidden" name="dir" value={dir} />
      <button
        type="submit"
        disabled={!on}
        aria-label={dir === "up" ? "위로" : "아래로"}
        className="block h-6 w-6 rounded border border-[var(--line)] text-xs leading-none enabled:hover:border-[var(--accent)] enabled:hover:text-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-30"
      >
        {dir === "up" ? "▲" : "▼"}
      </button>
    </form>
  );
  return (
    <div className="flex flex-col gap-1">
      {btn("up", up)}
      {btn("down", down)}
    </div>
  );
}

/**
 * 줄마다 묶인 번호(대표 2026-12-03 번호·작업 어긋남). 어긋나면 빨간 줄과 '옮기기'.
 * 번호만 바꾸는 것은 금액·승인과 상관없어 승인·발급한 견적에서도 된다(보관된 견적 빼고)
 */
function LineDamage({
  l,
  damages,
  m,
  roId,
  eid,
  canMove,
  draft,
  no,
  tag,
}: {
  /** 작업항목 번호(②-1)와 부위 꼬리표(요3·추1), 대표 2026-12-06 */
  no: string;
  tag?: string;
  l: { id: string; damageId: string | null; name: string; category: string };
  damages: Dmg[];
  m?: LineMismatch & { now: Dmg | null; suggest: Dmg | null };
  roId: string;
  eid: string;
  canMove: boolean;
  draft: boolean;
}) {
  const d = damages.find((x) => x.id === l.damageId);
  const chip = (
    <span
      className={`mr-1 inline-block rounded px-1 text-xs font-semibold ${m?.block ? "bg-[var(--danger)] text-white" : m ? "bg-[var(--warn)] text-white" : "border border-[var(--line-strong)] text-[var(--fg)]"}`}
    >
      {d ? (
        // 휴대폰 두 줄 카드에서는 번호만(부위는 바로 옆 항목 이름에 있다, globals.css .chip-part)
        <>
          {no}
          {tag && `·${tag}`}
          <span className="chip-part">
            {damageLabel(d).slice(`${d.seq}번`.length)}
          </span>
        </>
      ) : (
        <>
          {no} 그 밖의 작업
        </>
      )}
    </span>
  );
  // 번호 바꾸기(대표 2026-12-03 '옮기기 역할?'): 지금 번호는 빼고 다른 번호를 골라야 누를 수 있다
  const move = (want: string) => (
    <form
      action={estimateAction}
      className="pick-ok contents! text-[var(--fg)]"
    >
      <Hidden roId={roId} id={eid} intent="moveLine" />
      <input type="hidden" name="lineId" value={l.id} />
      {/* 지금 번호는 목록에서 빼고, 고르기 전(빈 칸)에는 '적용'이 막힌다. 빨간 줄은 맞는 번호를 미리 골라 둔다 */}
      <SelectField
        help="est.damage"
        name="damageId"
        required
        defaultValue={want}
        placeholder="다른 번호 고르기"
        options={damageOpts(damages, NO_DAMAGE).filter(
          (o) => o.value !== (l.damageId ?? NO_DAMAGE),
        )}
      />
      <ApplyButton label="이 번호로 바꾸기" />
    </form>
  );
  // 진단에 없는 부위를 새 번호로 더하기(대표 2026-12-03). 기본값은 줄 이름에 적힌 부위 중 진단에 없는 것
  const named =
    partsInLine(l.name).find((p) => !damages.some((d) => d.part === p)) ?? "";
  const add = (
    <form
      action={estimateAction}
      className="pick-ok contents! text-[var(--fg)]"
    >
      <Hidden roId={roId} id={eid} intent="addDamage" />
      <input type="hidden" name="lineId" value={l.id} />
      <SelectField
        help="est.newDamage"
        name="part"
        required
        defaultValue={named}
        placeholder="부위 고르기"
        options={BODY_PARTS.map((b) => ({
          value: b.id,
          label: sideText(b.label),
        }))}
      />
      <ApplyButton label="새 번호로 더하기" />
    </form>
  );
  return (
    <>
      {!m && canMove ? (
        // 번호 바꾸기(대표 2026-12-03): 펼침 줄 대신 번호 칩 앞 연필. 칩이나 연필을 누르면 아래에 고르기 칸이 열린다
        <details className="text-xs text-[var(--muted)]">
          <summary
            className="inline-flex cursor-pointer list-none items-center gap-1 [&::-webkit-details-marker]:hidden"
            data-tip="부위 번호 바꾸기(다른 번호로 옮기거나 새 번호 더하기)"
          >
            <span
              aria-hidden
              className="text-sm leading-none text-[var(--muted)] hover:text-[var(--accent)]"
            >
              ✎
            </span>
            <span className="sr-only">번호 바꾸기</span>
            {chip}
          </summary>
          <PickGrid>
            {move("")}
            {add}
          </PickGrid>
        </details>
      ) : (
        chip
      )}
      {m && (
        <div
          className={`my-1 rounded border px-2 py-1 text-xs ${m.block ? "border-[var(--danger)] text-[var(--danger)]" : "border-[var(--warn)] bg-[var(--warn-soft)] text-[var(--warn)]"}`}
        >
          {/* 휴대폰에서는 긴 설명(est-long)을 빼고 짧게(globals.css) */}
          {!m.block && (
            <span className="est-long">
              확인해 보세요(알림일 뿐, 검토 요청은 됩니다).{" "}
            </span>
          )}
          {m.missing ? (
            "부위 번호가 없습니다. 어느 번호의 일인지 골라 주세요(번호 없이 둘 수 있는 것은 구분 '기타'뿐)"
          ) : m.absent?.length ? (
            <>
              이름에 적힌{" "}
              <b>{m.absent.map((p) => partName(p, null)).join(", ")}</b>{josa(m.absent.map((p) => partName(p, null)).join(", "), "이")}
              진단 번호에 없습니다.
              <span className="est-long">
                {" "}
                아래 &lsquo;새 번호로 더하기&rsquo;로 번호를 만드세요
              </span>
            </>
          ) : (
            <>
              {m.req
                ? `요청 글로 보면 ${[m.req, ...(m.alt ?? []).map((a) => a.req)].map((r) => `요${r.no}(${r.text})`).join(" 또는 ")}의 일입니다.`
                : m.now
                  ? "이름에 적힌 부위와 번호가 다릅니다."
                  : "번호가 없습니다."}{" "}
              맞는 곳:{" "}
              <b>{m.suggest ? [m.suggest, ...(m.alt ?? []).map((a) => a.d)].map((d) => damageLabel(d)).join(" 또는 ") : "그 밖의 작업"}</b>
            </>
          )}
          {canMove && (
            <PickGrid>
              {move(m.suggest?.id ?? (m.missing ? (damages[0]?.id ?? "") : ""))}
              {!m.suggest && add}
            </PickGrid>
          )}
        </div>
      )}
    </>
  );
}

function groupOptions(lines: Est["lines"]) {
  return approvalGroups(lines).map((g) => ({
    value: g.key,
    label:
      g.names.length > 1
        ? `${g.names[0]} 외 ${g.names.length - 1}건`
        : g.names[0],
    sub: g.names.length > 1 ? g.names.join(" · ") : undefined,
    amount: g.sum,
  }));
}

/** 고객 승인(STD-03 5절): 링크 보내기·매장 서명·보험사 회신, 받은 뒤에는 기록 */
function Approval({
  e,
  roId,
  canWrite,
  today,
  zones,
  partner,
}: {
  e: Est;
  roId: string;
  canWrite: boolean;
  today: string;
  zones: ApprovalZone[];
  partner: boolean;
}) {
  const answered =
    e.status === "accepted" ||
    e.status === "partial" ||
    e.status === "declined";
  if (answered) {
    const ok = totals(e.lines, true);
    return (
      <div className="space-y-2 text-sm">
        <p>
          <Badge
            tone={
              e.status === "declined"
                ? "danger"
                : e.status === "partial"
                  ? "warn"
                  : "ok"
            }
          >
            {ESTIMATE_STATUS_LABEL[e.status]}
          </Badge>{" "}
          {e.approvedAt && fmtTime(e.approvedAt)}
        </p>
        <p>
          {approvalMethodLabel(e.approvalMethod)} · 승인자{" "}
          <b>{e.approverName}</b>
        </p>
        <p className="text-xs text-[var(--muted)]">
          본인 확인: {e.approvalRef}
        </p>
        <ul className="space-y-0.5">
          {approvalGroups(e.lines).map((g) => (
            <li
              key={g.key}
              className={g.approved ? "" : "text-[var(--muted)] line-through"}
            >
              {g.approved ? "✓" : "✗"} {g.names.join(" · ")}{" "}
              <span className="tabular-nums">{won(g.sum)}원</span>
            </li>
          ))}
        </ul>
        <p className="font-semibold">
          승인 금액 {won(ok.total)}원(부가세 포함)
        </p>
        {e.approvalSignature && (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={`/api/files/${e.approvalSignature}`}
            alt="고객 서명"
            className="h-20 rounded border border-[var(--line)] bg-white"
          />
        )}
      </div>
    );
  }
  if (e.status !== "sent") return null;
  const expired = !!e.validUntil && e.validUntil < today;
  if (expired)
    return (
      <p className="text-sm text-[var(--danger)]">
        유효기간({e.validUntil})이 지나 승인을 받을 수 없습니다. 고객이 원하면
        수리 건에서 새 차수로 다시 견적합니다.
      </p>
    );
  if (!canWrite)
    return (
      <p className="text-sm text-[var(--muted)]">
        상담원이 고객 승인을 받습니다.
      </p>
    );
  const opts = groupOptions(e.lines);
  // 간소화 '업체 고객 담당자 승인 기록'(대표 2026-12-03): 업체 담당자는 우리 앱에 서명하지 않고 그쪽 앱·전화·카톡으로 승인한다
  if (partner)
    return (
      <div className="space-y-3 text-sm">
        <p className="text-[var(--muted)]">
          업체 담당자가 그쪽 앱·전화·카톡으로 승인하면 받은 곳을 골라
          기록합니다. 여러 대는{" "}
          <Link
            href="/portal-orders#partner-approve"
            className="text-[var(--accent)] hover:underline"
          >
            업체 주문 앱
          </Link>
          에서 한 번에 기록합니다.
        </p>
        <AssistForm
          id={`est-partner-${e.id}`}
          action={estimateAction}
          className="space-y-3"
        >
          <Hidden roId={roId} id={e.id} intent="partner" />
          <ApprovalMap zones={zones} car={carOf(e.vehicle)} />
          <AmountChecklist
            help="approve.groups"
            name="groups"
            totalLabel="승인한 작업(부가세 별도)"
            options={opts}
          />
          <RadioRow
            help="approve.channel"
            name="channel"
            required
            options={Object.entries(PARTNER_CHANNELS).map(([value, label]) => ({
              value,
              label,
            }))}
          />
          <TextField
            help="approve.partnerName"
            name="approverName"
            required
            defaultValue={e.customer.name}
            from="고객 기록"
          />
          <TextField help="approve.partnerNote" name="partnerNote" />
          <SubmitButton>담당자 승인 기록</SubmitButton>
        </AssistForm>
      </div>
    );
  return (
    <div className="space-y-3 text-sm">
      <p className="text-[var(--muted)]">
        전화로만 받은 승인은 인정하지 않습니다. 링크나 서명으로 받습니다.
      </p>
      <form action={estimateAction} className="space-y-1">
        <Hidden roId={roId} id={e.id} intent="sendLink" />
        {e.approvalSentAt && (
          <p>
            {e.approvalSentOk ? "링크 보냄" : "⚠ 링크 발송 실패"}{" "}
            {fmtTime(e.approvalSentAt)} — 다시 보내면 앞 링크는 닫힙니다
          </p>
        )}
        <SubmitButton variant={e.approvalSentAt ? "secondary" : "primary"}>
          {e.approvalSentAt
            ? "승인 링크 다시 보내기"
            : "승인 링크 보내기(문자·알림톡)"}
        </SubmitButton>
      </form>
      <details>
        <summary className="cursor-pointer font-semibold text-[var(--accent)]">
          매장에서 서명 받기
        </summary>
        <AssistForm
          id={`est-store-${e.id}`}
          action={estimateAction}
          className="mt-2 space-y-3"
        >
          <Hidden roId={roId} id={e.id} intent="store" />
          <ApprovalMap zones={zones} car={carOf(e.vehicle)} />
          <AmountChecklist
            help="approve.groups"
            name="groups"
            totalLabel="고른 작업(부가세 별도)"
            options={opts}
          />
          <TextField
            help="approve.name"
            name="approverName"
            required
            defaultValue={e.customer.name}
            from="고객 기록"
          />
          <SignaturePad hint="고객이 이 칸에 서명합니다(태블릿을 건네 주세요)" />
          <SubmitButton>승인 기록</SubmitButton>
        </AssistForm>
      </details>
      {e.kind === "insurance" && (
        <details>
          <summary className="cursor-pointer font-semibold text-[var(--accent)]">
            보험사 회신 기록
          </summary>
          <AssistForm
            id={`est-ins-${e.id}`}
            action={estimateAction}
            className="mt-2 space-y-3"
          >
            <Hidden roId={roId} id={e.id} intent="insurer" />
            <ApprovalMap zones={zones} car={carOf(e.vehicle)} />
            <AmountChecklist
              help="approve.groups"
              name="groups"
              totalLabel="보험사가 인정한 작업(부가세 별도)"
              options={opts}
            />
            <TextField
              help="approve.insurerName"
              name="approverName"
              required
            />
            <TextField help="approve.insurerRef" name="insurerRef" required />
            <SubmitButton>회신 기록</SubmitButton>
          </AssistForm>
        </details>
      )}
    </div>
  );
}

const opts = (o: Record<string, string>) =>
  Object.entries(o).map(([value, label]) => ({ value, label }));
const wonT = (n: number | null | undefined) =>
  n == null ? "—" : `${n.toLocaleString("ko-KR")}원`;
const won = (n: number) => n.toLocaleString("ko-KR");
type Line = Awaited<ReturnType<typeof getEstimate>>["lines"][number];

function Hidden({
  roId,
  id,
  intent,
}: {
  roId: string;
  id: string;
  intent: string;
}) {
  return (
    <>
      <input type="hidden" name="roId" value={roId} />
      <input type="hidden" name="estimateId" value={id} />
      <input type="hidden" name="intent" value={intent} />
    </>
  );
}

/** 견적 줄 고르기 목록: 숨긴 항목은 빼고(이미 그 항목인 줄은 보이게), 금액은 지금 도장 등급으로. 업체 단가표 견적이면 업체 고정 금액 */
async function pickList(
  db: Awaited<ReturnType<typeof getDb>>,
  grade: PaintGrade,
  rc: RateCtx,
): Promise<Pick> {
  const t = rc.t;
  if (rc.partner) {
    const p = rc.partner;
    const defs = await partnerDefs(db, p.customerId);
    // 견적엔 업체 금액만(표준 시간은 공정 칸이 공임 기준표에서 바로 읽음, 대표 2026-12-18)
    const items = defs.filter((d) => !d.rule).map((d) => {
      const w = partnerWon(d.code, p);
      return {
        code: d.code,
        label: `${d.section} › ${d.name} — ${w == null ? "단가 없음" : `${w.toLocaleString("ko-KR")}원`}`,
        name: d.lineName,
        cat: d.cat,
        minutes: null,
        won: w ?? 0,
        fixed: true,
        hiddenOnly: d.hidden,
      };
    });
    return { items, rate: t.RATE, fixed: true };
  }
  const all = await laborCatalog(db);
  const items = all
    .filter((d) => d.cat)
    .map((d) => {
      const v = t[d.code];
      const minutes = d.kind === "hours" ? v : null;
      const amount =
        d.kind === "hours"
          ? laborWon(v, t)
          : usesGradeCoef(d.code)
            ? gradeWon(v, grade, t)
            : v;
      return {
        code: d.code,
        label: `${d.section} › ${d.name} — ${minutes != null ? `${fmtMinutes(minutes)} · ` : ""}${amount.toLocaleString("ko-KR")}원`,
        name: lineNameOf(d),
        cat: d.cat!,
        minutes,
        won: amount,
        hiddenOnly: d.hidden,
      };
    });
  return { items, rate: t.RATE };
}

type Pick = { items: PickItem[]; rate: number; /** 업체 단가 견적: 표준 시간은 작업 시간 분석용이라 견적에 안 보임(대표 2026-12-18) */ fixed?: boolean };

/** 부품 찾기에 넘길 것(차종 맞춤 목록·간편 등록 기본값) */
type PartCtx = {
  items: EstPartOpt[];
  car: string;
  suppliers: SupOpt[];
  canAddSupplier: boolean;
  defaults: { supplierId: string | null; vatMode: string };
  needSupplier: boolean;
};

function LineFields({
  l,
  kind,
  pick,
  part,
  damages,
  newPart = false,
  aliases,
}: {
  l?: Line;
  kind: string;
  pick: Pick;
  part: PartCtx;
  damages: Dmg[];
  /** 다른 말 → 표준 말 표: 줄 이름 칸 아래에 표준 낱말로 바꾸기(대표 2026-12-17) */ aliases: Aliases;
  /** 임시 부위 넣기: 번호는 새로 만들고, 줄 이름은 비우면 부위 이름 + 구분 */ newPart?: boolean;
}) {
  return (
    <div className="space-y-3">
      {l?.category === "part" ? (
        <PartPick
          {...part}
          aliases={aliases}
          sources={PART_SOURCES}
          current={{ id: l.stockItemId, name: l.name, supplierId: l.supplierId }}
        />
      ) : (
        <LaborPick
          items={pick.items.filter(
            (i) => !i.hiddenOnly || i.code === l?.laborCode,
          )}
          rate={pick.rate}
          current={l?.laborCode}
        />
      )}
      <div className="grid gap-3 md:grid-cols-3">
        <SelectField
          help="est.payer"
          name="payer"
          defaultValue={l?.payer ?? kind}
          options={opts(ESTIMATE_KIND)}
        />
        <SelectField
          help="est.category"
          name="category"
          required
          defaultValue={l?.category ?? ""}
          placeholder="고르기"
          options={opts(LINE_CATEGORIES).filter(
            (o) => !newPart || o.value !== "part",
          )}
        />
        <TextField
          help="est.name"
          name="name"
          required={!newPart}
          {...(newPart
            ? { placeholder: "비우면 부위 이름 + 구분(예: 뒤펜더(C필러) 도장)" }
            : {})}
          defaultValue={l?.name ?? ""}
        />
        <AliasHint field="name" mode="text" aliases={aliases} />
      </div>
      {!newPart && (
        <SelectField
          help="est.damage"
          name="damageId"
          defaultValue={l?.damageId ?? ""}
          options={damageOpts(damages)}
        />
      )}
      {/* 임시 부위 넣기는 공임 줄만(부품은 번호가 생긴 뒤 '부품 넣기'로 — 등록 품목을 골라야 해서) */}
      {!newPart && (
        <div className="grid gap-3 md:grid-cols-4">
          <SelectField
            help="est.partCode"
            name="partCode"
            short
            defaultValue={l?.partCode ?? ""}
            placeholder="부품일 때만"
            options={opts(PART_CODES)}
          />
          <TextField
            help="est.partNo"
            name="partNo"
            defaultValue={l?.partNo ?? ""}
          />
          <NumberField
            help="est.qty"
            name="qty"
            unit="개"
            min={1}
            max={99}
            defaultValue={l?.qty ?? 1}
          />
          <NumberField
            help="est.unitWon"
            name="unitWon"
            unit="원"
            min={0}
            defaultValue={l?.unitWon ?? null}
          />
        </div>
      )}
      {!newPart && (!l || l.category === "part") && (
        <RadioRow
          help="est.unitVat"
          name="unitVat"
          defaultValue="excluded"
          options={[
            { value: "excluded", label: "부가세 별도" },
            { value: "included", label: "부가세 포함" },
          ]}
        />
      )}
      <div className="grid gap-3 md:grid-cols-3">
        {pick.fixed ? (
          <input type="hidden" name="laborMinutes" defaultValue={l?.laborMinutes ? String(l.laborMinutes) : ""} />
        ) : (
          <NumberField
            help="est.laborMinutes"
            name="laborMinutes"
            unit="분"
            min={0}
            max={6000}
            defaultValue={l?.laborMinutes || null}
          />
        )}
        <NumberField
          help="est.laborWon"
          name="laborWon"
          unit="원"
          min={0}
          defaultValue={l?.laborWon || null}
        />
        <TextField
          help="est.lineNote"
          name="lineNote"
          defaultValue={l?.note ?? ""}
        />
      </div>
    </div>
  );
}

export default async function EstimatePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string; eid: string }>;
  searchParams: Promise<{ error?: string; notice?: string; part?: string }>;
}) {
  const [{ id: roId, eid }, { error, notice, part: partFocus }] =
    await Promise.all([params, searchParams]);
  const user = await requireUser();
  const db = await getDb();
  await redirectIfGone(db, roId, eid);
  // 바꾼 것 없이 남은 변경 견적은 지운다(대표 2026-12-02). 지금 보는 견적이 그 작성 중 견적이면 건드리지 않는다
  const dropped = can(user, "estimate.write")
    ? await dropUnchangedRevisions(db, user.id, roId, { keep: eid })
    : [];
  const e = await getEstimate(db, eid);
  const shop = await branchShopInfo(db, e.ro.branchId);
  const [damages, damagePhotos, aliases, subExtras] = await Promise.all([
    listDamage(db, e.repairOrderId),
    listDamagePhotos(db, e.repairOrderId),
    loadAliases(db),
    loadSubParts(db),
  ]);
  const canWrite = can(user, "estimate.write");
  const draft = e.status === "draft" && canWrite;
  // 보증 재작업 수리 건(대표 2026-12-07): 줄마다 보증(0원)·유상
  const rwMode = (e.ro.rework as Rework | null)?.mode ?? null;
  // 동시 수정 확인 표(고치기 양식마다)
  const [freshHead, freshLines] = draft
    ? await Promise.all([
        freshFor(db, "estimate.header", eid),
        freshForMany(
          db,
          "estimate.line",
          e.lines.map((l) => l.id),
        ),
      ])
    : [undefined, {} as Record<string, string>];
  // 작성 중 새 차수면 앞 차수와 비교(바꾼 것 없으면 '고치기 취소' 안내)
  const revState = draft ? await revisionState(db, eid) : null;
  // 변경 견적이 앞 승인보다 얼마나 늘었는지(정책값 '견적 초과 허용'): 작성 중~고객 승인 전까지 보인다
  const overrun = draft
    ? revState?.overrun
    : ["review", "approved", "sent"].includes(e.status)
      ? (await revisionState(db, eid))?.overrun
      : null;
  const t = totals(e.lines);
  // 줄 이름 → 부위는 설정 › 테크베이 › 부위 이름 낱말표로 읽는다(예: 전면 하단 그릴 = 앞범퍼, 대표 2026-12-04)
  const tw = compileRules(await loadRules(db)).text;
  // 차 그림은 이 견적 줄에 붙은 번호만(인쇄와 같게, 대표 2026-12-04 "항목이 1번밖에 없는데 왜 그림에 2번이 나오나?")
  // 번호 사슬(대표 2026-12-06): 작업항목 번호 ②-1, 부위 꼬리표 요3·추1(테크베이 차)
  const lineNoOf = lineLabeler(damages);
  const tbOrder = await techbayOrderOfRo(db, e.repairOrderId);
  const dmgTags = damageTags(damages, !!tbOrder);
  // 테크베이 차: 줄 글이 다른 번호에 묶인 요청 글과 같으면 알림(대표 2026-12-06 "①-3은 요1과 연결되어야")
  const reqTexts = ((tbOrder?.checked as { lines?: { no: number; text: string; skip?: boolean }[] } | null)?.lines ?? []).filter((r) => !r.skip).map((r) => ({ no: r.no, text: r.text }));
  const usedIds = new Set(e.lines.map((l) => l.damageId).filter(Boolean));
  const mapDamages = damages.filter((d) => usedIds.has(d.id));
  const mism = new Map(
    lineMismatches(e.lines, damages, tw).map((m) => [m.lineId, m]),
  );
  const reqMism = reqMismatchesAll(e.lines, damages, reqTexts, reqCut(await loadPolicy(db)), shapeWordsOf(await linkOpts(db))).filter((m) => !mism.has(m.lineId));
  for (const m of reqMism) mism.set(m.lineId, m);
  const mismBlock = [...mism.values()].filter((m) => m.block).length;
  const issuesBase = [
    ...estimateIssues(e.lines, {
      registeredOn: e.vehicle.registeredOn,
      mileage: e.ro.mileage,
    }),
    ...lineDamageIssues(e.lines, damages, tw),
  ];
  // 번호 옮기기: 금액과 상관없어 작성 중이 아니어도(보관된 견적 빼고) 된다
  const canMove = canWrite && e.status !== "void";
  // 항목 구분 바로 고치기(대표 2026-12-04 "항목 구분 고치는 것은 어디?"): 금액은 그대로, 작성 중·발급·승인 모두
  const canRecat = canRecategorize(user) && e.status !== "void";
  const reviewer = await resolveApprover(
    db,
    "estimate",
    e.totalWon,
    e.createdBy ? await rolesOf(db, e.createdBy) : [],
  );
  const canReview =
    e.status === "review" &&
    (user.roles.includes(reviewer) || user.roles.includes("owner"));
  const missingShop = shopMissing(shop);
  const aosOn = draft && (await aosEnabled(db));
  const aosUp = aosOn ? await loadAosEstimate(db, user.id, eid) : null;
  const rc = await ratesForEstimate(db, e);
  const pick = draft
    ? await pickList(db, e.paintGrade as PaintGrade, rc)
    : { items: [], rate: 0 };
  const hint = draft ? await rerateHint(db, e) : null;
  // 머리 칸 출처 딱지·관제 값 늦게 들어옴 알림(대표 2026-12-10)
  const head = headInfoOf(e, e.vehicle, await rscFillsOf(db, e.vehicle.plateNo));
  const staleNote = staleText(e, head.stale);
  // 테크베이 판금 단계(대표 2026-12-09): 판금 줄마다 경·중·심
  const sheet = rc.partner?.sheet ?? null;
  const sheetTiers = sheet ? sheet.tiers.map((x) => ({ k: x.k, name: x.name, text: tierWonText(x), signs: x.signs, range: x.maxWon != null })) : [];
  // 부품 줄의 주문 업체 이름(대표 2026-12-08: 견적에서 고름)
  const lineSupIds = [...new Set(e.lines.map((l) => l.supplierId).filter((x): x is string => !!x))];
  const lineSup = new Map(
    (lineSupIds.length
      ? await db.select({ id: supplier.id, name: supplier.name }).from(supplier).where(inArray(supplier.id, lineSupIds))
      : []
    ).map((x) => [x.id, x.name]),
  );
  // 부품 찾기: 수리 차 차종에 맞는 품목 먼저, 단가는 업체 단가표 → 매입가 + 부품 이윤율(정책값)
  const partCtx: PartCtx = draft
    ? await (async () => {
        const pol = await loadPolicy(db, seoulDate());
        const [items, car, suppliers, defaults] = await Promise.all([
          estimatePartList(
            db,
            e.repairOrderId,
            pol["estimate.part_margin_pct"],
          ),
          carOfRo(db, e.repairOrderId),
          supplierOptions(db),
          lastQuickDefaults(db, user.id),
        ]);
        return {
          items,
          car: car ? carLabel(car) : "",
          suppliers: suppliers.map((x) => ({ id: x.id, name: x.name, status: x.status, tail: supTail(x, SUPPLIER_STATUS) })),
          canAddSupplier: can(user, "supplier.manage"),
          defaults,
          needSupplier: pol["estimate.order_supplier_required"] === 1,
        };
      })()
    : {
        items: [],
        car: "",
        suppliers: [],
        canAddSupplier: false,
        defaults: { supplierId: null, vatMode: "excluded" },
        needSupplier: false,
      };
  // 부품 같은 공임 줄(작성 중만, 대표 2026-12-04)
  const partLike = draft
    ? partLikeLines(e.lines, partCtx.items)
    : new Map<string, EstPartOpt>();
  const issues = issuesBase;
  // 배운 것(대표 2026-12-07 "일일이 기준을 만들어야 하나?"): 직원이 고친 기록으로 배운 답을 추천만 한다
  const lc = draft ? await loadLearn(db) : null;
  const basis = lc ? await loadBasis(db) : null;
  const dmgById = new Map(damages.map((d) => [d.id, d]));
  // ③ 같은 줄을 매번 다른 구분으로 고쳤으면 알림
  const catHints =
    lc && basis
      ? e.lines.flatMap((l) => {
          const d = l.damageId ? dmgById.get(l.damageId) : null;
          const pure = ruleCategory(
            { ...l, category: "etc" },
            d,
            basis.calc,
            basis.catWords,
            basis,
            e.rateCustomerId,
          );
          const lr = learnedCategory(lc, l, pure, (k) =>
            pickFrom(lc, "cat", k),
          );
          return lr && lr.cat !== normCategory(l.category)
            ? [
                `'${l.name}' 줄은 ${lr.fixed ? "설정에서" : `지난 ${lr.n}번 중 ${lr.hit}번`} '${LINE_CATEGORIES[lr.cat]}'${josa(LINE_CATEGORIES[lr.cat], "으로")} 고쳤습니다(배운 답). 맞으면 줄의 항목 구분을 바꾸세요`,
              ]
            : [];
        })
      : [];
  // 자동 견적과 다른 줄(대표 2026-12-07): 손으로 더한 줄은 '규칙으로', 규칙이 넣는 줄인데 없으면 '다음부터 안 넣기'
  const autoDiff =
    draft && canWrite
      ? await autoLineDiff(db, e).then((x) => ({
          ...x,
          extra: new Set(x.extra),
        }))
      : null;
  // ② 테크베이 요청마다 지난번에 함께 넣은 견적 줄 가운데 아직 없는 것
  const reqTextOf = new Map(reqTexts.map((r) => [r.no, r.text]));
  const estSug =
    lc && tbOrder
      ? damages.flatMap((d) => {
          const nos = (d.reqNos ?? []) as number[];
          const text = nos.length === 1 ? reqTextOf.get(nos[0]) : undefined;
          if (!text) return [];
          const have = new Set(
            e.lines.filter((l) => l.damageId === d.id).map((l) => tplKey(l)),
          );
          return pickEst(lc, textKey(text))
            .filter((p) => !have.has(p.ans) && !!p.payload)
            .map((p) => ({ d, no: nos[0], p, t: p.payload as EstTpl }));
        })
      : [];
  // 알림만(검토 요청은 됨, 대표 2026-12-04 "입력 도움은 도움이지 작업진행을 막아서는 안된다")
  const hints = [
    ...lineDamageNotices(e.lines, damages, tw),
    ...reqMism.map((m) => mismatchMsg(m)),
    ...catHints,
    ...[...partLike].map(([lid, it]) =>
      partLikeMsg(e.lines.find((x) => x.id === lid)!.name, it.name),
    ),
  ];
  const v = e.vehicle;
  const today = seoulDate();
  // 보관된 견적이면 지금 견적(가장 최근 차수)으로 안내
  const current =
    e.status === "void"
      ? (await listEstimates(db, e.repairOrderId))[0]
      : undefined;
  // '견적 고치기'(대표 요청 2026-12-01): 고객 승인 전에는 어느 상태든, 작업 단계에서는 승인한 견적을 변경 견적으로
  const roOpen =
    e.ro.status === "estimating" ||
    (e.ro.status === "working" &&
      (e.status === "accepted" || e.status === "partial"));
  const revise =
    canWrite && roOpen && e.status !== "draft" && e.status !== "void"
      ? e.status === "review" || e.status === "approved"
        ? "누르면 작성 중으로 돌아갑니다. 고친 뒤 다시 검토 요청 → 발급합니다(검토 기록은 지워지고 감사 기록에 남음)."
        : e.status === "sent"
          ? `고객에게 보낸 이 견적은 고치지 않고 보관하며, ${e.rev + 1}차 견적으로 베껴 고칩니다. 이 견적은 폐기되어 고객 승인 링크가 닫힙니다. 고친 뒤 검토 → 발급 → 고객 승인을 다시 받습니다.`
          : e.status === "declined"
            ? `${e.rev + 1}차 견적으로 베껴 고칩니다. 고친 뒤 검토 → 발급 → 고객 승인을 다시 받습니다.`
            : `고객이 승인한 견적입니다. 이 견적은 그대로 두고(지금 작업의 근거) ${e.rev + 1}차 변경 견적으로 베껴 고칩니다. 수리 건은 '견적·승인'으로 돌아가고, 이미 승인한 공정은 계속할 수 있습니다. 고객이 새 차수를 승인하면 작업 지시서·발주가 새 차수에 이어지고, 거절하면 앞 승인대로 작업합니다.`
      : null;

  return (
    <div>
      <PageTitle
        help="repairs.estimate"
        std="F-03-02 · 별지 제89호의3"
        crumbs={[{ label: `수리 건 ${e.ro.docNo}`, href: `/repairs/${roId}` }]}
        sub={
          <>
            {e.rev}차 견적 · 작성 {e.writer ?? "—"} ·{" "}
            <Link href={`/repairs/${roId}`} className="text-[var(--accent)]">
              수리 건 {e.ro.docNo}
            </Link>
            의 진단에서 불러옴
          </>
        }
        actions={
          <>
            <Badge
              tone={
                e.status === "draft"
                  ? "warn"
                  : e.status === "sent"
                    ? "ok"
                    : "accent"
              }
            >
              {ESTIMATE_STATUS_LABEL[e.status]}
            </Badge>
            {(e.status === "sent" ||
              e.status === "accepted" ||
              e.status === "partial") && (
              <PrintLink href={`/repairs/${roId}/estimate/${eid}/print`}>
                견적서 인쇄
              </PrintLink>
            )}
            {(e.status === "accepted" || e.status === "partial") && (
              <>
                <PrintLink
                  href={`/repairs/${roId}/estimate/${eid}/worker`}
                  variant="secondary"
                  title="차에 붙여 둘 작업자용 한 장(금액 없음)"
                >
                  작업자용 인쇄
                </PrintLink>
                <PrintLink
                  href={`/repairs/${roId}/estimate/${eid}/worker/parts`}
                  variant="secondary"
                  title="파츠×작업 표로 뽑는 작업자용 한 장(금액 없음)"
                >
                  작업별 인쇄
                </PrintLink>
              </>
            )}
            {e.status !== "draft" && e.status !== "void" && (
              <Link
                href={`/repairs/${roId}/estimate/${eid}/category`}
                className={buttonClass("secondary")}
                title="발급·승인·출고한 견적도 금액은 그대로 두고 항목 구분만 고칩니다"
              >
                항목 구분 고치기
              </Link>
            )}
          </>
        }
      >
        견적 {e.docNo}
      </PageTitle>
      <ErrorBox message={error} />
      {notice && <Notice>{notice}</Notice>}
      {dropped.map((d) => (
        <Notice key={d.docNo}>
          바꾼 것 없이 남아 있던 변경 견적 {d.docNo}{josa(d.docNo, "을")} 지웠습니다.{" "}
          {d.base.docNo}({d.base.rev}차) 승인대로 작업합니다.
        </Notice>
      ))}
      {revState?.unchanged && (
        <div className="mt-3 flex flex-wrap items-center gap-3 rounded-md border border-[var(--warn)] bg-[var(--warn-soft)] px-3 py-2.5 text-sm">
          <p className="min-w-0 flex-1">
            이 {e.rev}차는{" "}
            <Link
              href={`/repairs/${roId}/estimate/${revState.base.id}`}
              className="underline"
            >
              {revState.base.docNo}({revState.base.rev}차)
            </Link>
            와 <b>달라진 것이 아직 없습니다.</b> 고칠 것이 없으면 &lsquo;고치기
            취소&rsquo;를 누르세요.
            {revState.changeOrder &&
              ` 바꾸지 않고 수리 건으로 나가도 저절로 지워지고 ${revState.base.rev}차 승인대로 작업합니다.`}
          </p>
          <form action={estimateAction}>
            <Hidden roId={roId} id={eid} intent="discard" />
            <SubmitButton variant="secondary">
              고치기 취소({revState.base.rev}차로)
            </SubmitButton>
          </form>
        </div>
      )}
      {overrun && overrun.diff !== 0 && (
        <p
          className={`mt-3 rounded-md border px-3 py-2 text-sm ${overrun.over ? "border-[var(--warn)] bg-[var(--warn-soft)]" : "border-[var(--line)] bg-[var(--bg)]"}`}
        >
          변경 견적: 앞 승인 금액보다{" "}
          <b>
            {overrun.diff > 0 ? "+" : "−"}
            {won(Math.abs(overrun.diff))}원({overrun.diff > 0 ? "+" : ""}
            {overrun.pct}%)
          </b>
          {overrun.diff > 0 &&
            (overrun.over
              ? ` — 견적 초과 허용 ${overrun.allowPct}%를 넘습니다.`
              : ` — 견적 초과 허용 ${overrun.allowPct}% 안입니다.`)}{" "}
          고객 재승인은 그대로 받습니다.{" "}
          <Link
            href="/settings/policies?key=estimate.overrun_pct"
            className="text-[var(--accent)] underline"
          >
            허용 비율
          </Link>
        </p>
      )}
      {e.status === "void" && (
        <p className="mt-3 rounded-md border border-[var(--line)] bg-[var(--bg)] px-3 py-2 text-sm">
          이 견적({e.rev}차)은 고쳐서 새 차수로 바뀌어 <b>보관된 견적</b>입니다.
          기록으로만 남고 고칠 수도, 고객 승인을 받을 수도 없습니다.
          {current && (
            <>
              {" "}
              지금 견적은{" "}
              <Link
                href={`/repairs/${roId}/estimate/${current.id}`}
                className="text-[var(--accent)] underline"
              >
                {current.docNo}({current.rev}차,{" "}
                {ESTIMATE_STATUS_LABEL[current.status]})
              </Link>
              입니다.
            </>
          )}
        </p>
      )}
      <p className="mt-3 text-sm">
        {e.customer.name} · <b><Plate v={v.plateNo} /></b>{" "}
        {carText(v)} · 주행{" "}
        {e.ro.mileage != null ? `${won(e.ro.mileage)}km` : "—"} · 차대번호{" "}
        {v.vin ?? "—"}
      </p>

      <div className="mt-4 grid gap-4 xl:grid-cols-3 xl:items-start">
        <div className="space-y-4 xl:col-span-2">
          <Card
            title="견적 머리"
            help={{ kind: "panel", id: "est.header" }}
            actions={
              <span className="flex min-w-0 flex-wrap items-center gap-1.5 text-sm">
                <span className="text-[var(--muted)]">단가</span>
                <b className="min-w-0">{(e.rateLabel ?? rc.label).replace(/^업체 단가표:\s*/, "")}</b>
                {e.rateCustomerId && <HelpButton topic={{ kind: "panel", id: "est.partnerRate" }} name="업체 단가표" />}
                {e.rateCustomerId && can(user, "rates.partner") && (
                  <Link
                    href={`/settings/labor/partner?c=${e.rateCustomerId}`}
                    title="업체 단가표 보기"
                    aria-label="업체 단가표 보기"
                    className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-[var(--line-strong)] font-semibold hover:bg-[var(--surface-2)]"
                  >
                    ₩
                  </Link>
                )}
              </span>
            }
          >
            {hint?.differs && (
              <div className="mb-3 rounded-md border border-[var(--warn)] bg-[var(--warn-soft)] px-3 py-2 text-sm">
                <p>
                  이 수리 건에 지금 맞는 단가는 <b>{hint.label}</b>입니다. 이
                  견적은 다른 단가로 만들어졌습니다.
                </p>
                <form action={estimateAction} className="mt-2">
                  <Hidden roId={roId} id={eid} intent="rerate" />
                  <SubmitButton variant="secondary">
                    적용 단가로 다시 계산
                  </SubmitButton>
                  <span className="ml-2 text-xs text-[var(--muted)]">
                    진단에서 나온 공임 줄만 다시 만듭니다. 부품 단가·손으로 넣은
                    줄은 그대로
                  </span>
                </form>
              </div>
            )}
            {draft ? (
              <AssistForm
                id={`est-h-${eid}`}
                domId={`est-h-form-${eid}`}
                action={estimateAction}
                fresh={freshHead}
                className="space-y-3"
              >
                <Hidden roId={roId} id={eid} intent="header" />
                {/* 한 줄 머리 칸(대표 2026-12-10 "촘촘하게"): 이름 [값] 출처 딱지, 칸 설명은 제목 ? 에 */}
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                  <InlineSelect
                    help="est.kind"
                    name="kind"
                    defaultValue={e.kind}
                    options={opts(ESTIMATE_KIND)}
                    src={{ kind: "ro", title: `수리 건 ${e.ro.docNo}에서 불러옴` }}
                  />
                  {/* 도장: 색 코드·이름 + 도장 등급 한 칸(코트·색 종류는 등급에 들어 있어 두 번 보이지 않음) */}
                  <InlineSelect
                    help="est.paintGrade"
                    name="paintGrade"
                    label="도장"
                    defaultValue={e.paintGrade}
                    options={opts(PAINT_GRADES)}
                    src={head.gradeSrc}
                    before={
                      <span
                        title={head.colorSrc?.title ?? "차량 색 정보가 아직 없습니다(테크베이 차는 관제에서 채워짐)"}
                        className={head.color ? "font-medium" : "text-[var(--muted)]"}
                      >
                        <ColorDot hex={v.colorHex} /> {head.color ?? "색 정보 없음"}
                      </span>
                    }
                  />
                  {e.rateCustomerId && (
                    <InlineSelect
                      help="est.origin"
                      name="origin"
                      defaultValue={e.origin ?? "dom"}
                      options={opts(ORIGINS)}
                      src={head.originSrc}
                    />
                  )}
                  <InlineDate
                    help="est.registeredOn"
                    name="registeredOn"
                    defaultValue={v.registeredOn ?? ""}
                    src={v.registeredOn ? { kind: "vehicle", title: "차량 기록에서 불러옴" } : null}
                  />
                  <InlineDate help="est.dueDate" name="dueDate" label="출고 예정" defaultValue={e.dueDate ?? ""} />
                  <InlineMemo
                    help="est.note"
                    name="note"
                    label="메모"
                    defaultValue={e.note ?? undefined}
                    after={
                      <SubmitButton variant="secondary" small title="머리 저장">
                        저장
                      </SubmitButton>
                    }
                  />
                </div>
              </AssistForm>
            ) : null}
            {draft && staleNote && (
              // 견적을 만든 뒤 관제에서 들어온 값이 견적과 다를 때(대표 2026-12-10): 저절로 바꾸지 않고 알리고 한 번에 다시 계산
              <form action={estimateAction} className="mt-2 flex flex-wrap items-center gap-2 rounded-md border border-[var(--warn)] bg-[var(--warn-soft)] px-3 py-1.5 text-sm">
                <Hidden roId={roId} id={eid} intent="header" />
                <input type="hidden" name="kind" value={e.kind} />
                <input type="hidden" name="paintGrade" value={head.stale.paintGrade ?? e.paintGrade} />
                {e.rateCustomerId && <input type="hidden" name="origin" value={head.stale.origin ?? e.origin ?? "dom"} />}
                <input type="hidden" name="dueDate" value={e.dueDate ?? ""} />
                <input type="hidden" name="note" value={e.note ?? ""} />
                <input type="hidden" name="registeredOn" value={v.registeredOn ?? ""} />
                <span>
                  ⚠ 견적을 만든 뒤 들어온 관제 값: <b>{staleNote.now}</b> (이 견적은 {staleNote.was})
                </span>
                <SubmitButton variant="secondary" small>
                  관제 값으로 다시 계산
                </SubmitButton>
              </form>
            )}
            {draft ? null : (
              <dl className="grid gap-1 text-sm sm:grid-cols-2">
                <div>
                  견적구분:{" "}
                  {ESTIMATE_KIND[e.kind as keyof typeof ESTIMATE_KIND]}
                </div>
                <div>
                  도장 등급:{" "}
                  {PAINT_GRADES[e.paintGrade as keyof typeof PAINT_GRADES]}
                </div>
                {e.rateCustomerId && (
                  <div>
                    국산·수입:{" "}
                    {ORIGINS[(e.origin ?? "dom") as keyof typeof ORIGINS]}
                  </div>
                )}
                <div>등록년월일: {v.registeredOn ?? "—"}</div>
                <div>출고 예정: {e.dueDate ?? "—"}</div>
                {e.note && (
                  <div className="sm:col-span-2 whitespace-pre-line">
                    메모: {e.note}
                  </div>
                )}
              </dl>
            )}
          </Card>

          {aosOn && (
            <Card
              title="AOS 견적서 엑셀로 채우기"
              help={{ kind: "panel", id: "est.aos" }}
            >
              {aosUp ? (
                <div className="space-y-3">
                  <p className="text-sm">
                    {aosUp.fileName} · {aosUp.lines.length}줄 · 합계{" "}
                    {wonT(aosLinesTotal(aosUp.lines))}(부가세 별도)
                    {aosUp.head.subtotal != null &&
                      (aosUp.head.subtotal === aosLinesTotal(aosUp.lines) ? (
                        <Badge tone="ok">AOS 소계와 같음</Badge>
                      ) : (
                        <Badge tone="warn">
                          AOS 소계 {wonT(aosUp.head.subtotal)}{josa(wonT(aosUp.head.subtotal), "과")} 다름
                        </Badge>
                      ))}
                  </p>
                  <p className="text-xs text-[var(--muted)]">
                    AOS 접수번호 {aosUp.head.claimNo || "—"}{" "}
                    {aosUp.head.claimNo &&
                      aosUp.head.claimNo !== e.ro.claimNo &&
                      "(수리 건의 접수번호와 다름)"}{" "}
                    · 차량 <Plate v={aosUp.head.plate || "—"} />{" "}
                    {aosUp.head.plate &&
                      aosUp.head.plate !== v.plateNo.replace(/\s/g, "") &&
                      "(이 수리 건의 차량번호와 다름)"}{" "}
                    · AOS 시간당 공임 {wonT(aosUp.head.rateWon)}
                  </p>
                  <div className="max-h-72 overflow-auto">
                    <table className="w-full text-sm">
                      <thead className="text-left text-xs text-[var(--muted)]">
                        <tr>
                          <th className="py-1 pr-2">구분</th>
                          <th className="py-1 pr-2">항목</th>
                          <th className="py-1 pr-2 text-right">부품</th>
                          <th className="py-1 pr-2 text-right">공임</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--line)]">
                        {aosUp.lines.map((l, i) => (
                          <tr key={i}>
                            <td className="py-1 pr-2">
                              {LINE_CATEGORIES[l.category]}
                            </td>
                            <td className="py-1 pr-2">
                              {sideText(l.name)}
                              {l.partNo && (
                                <span className="ml-1 text-xs text-[var(--muted)]">
                                  {l.partNo}
                                </span>
                              )}
                            </td>
                            <td className="py-1 pr-2 text-right tabular-nums">
                              {l.unitWon ? wonT(l.qty * l.unitWon) : ""}
                            </td>
                            <td className="py-1 pr-2 text-right tabular-nums">
                              {l.laborWon ? wonT(l.laborWon) : ""}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {e.lines.length > 0 && (
                    <p className="text-xs text-[var(--warn)]">
                      이 견적에는 이미 {e.lines.length}줄이 있습니다. 넣으면 그
                      뒤에 더해지니, 같은 일을 두 번 적지 않게 확인해 주세요.
                    </p>
                  )}
                  {aosUp.skipped.length > 0 && (
                    <p className="text-xs text-[var(--muted)]">
                      건너뛴 줄: {aosUp.skipped.join(" / ")}
                    </p>
                  )}
                  <div className="flex flex-wrap gap-2">
                    <form action={estimateAction}>
                      <Hidden roId={roId} id={eid} intent="aosImport" />
                      <SubmitButton>견적에 넣기</SubmitButton>
                    </form>
                    <form action={estimateAction}>
                      <Hidden roId={roId} id={eid} intent="aosClear" />
                      <SubmitButton variant="secondary">
                        올린 파일 지우기
                      </SubmitButton>
                    </form>
                  </div>
                </div>
              ) : (
                <AssistForm
                  id={`est-aos-${eid}`}
                  action={estimateAction}
                  className="space-y-3"
                  guard={false}
                >
                  <Hidden roId={roId} id={eid} intent="aosUpload" />
                  <SheetFile help="aosEst.file" />
                  <SubmitButton>올려서 읽어 보기</SubmitButton>
                </AssistForm>
              )}
            </Card>
          )}
          <Card title="견적 내용" help={{ kind: "panel", id: "est.lines" }}>
            <EstimateMap
              damages={mapDamages}
              photos={damagePhotos}
              scope={`est-lines-${e.id}`}
              car={carOf(e.vehicle)}
              subs={pinSubsOf(subsByDamage(mapDamages, e.lines, [e.vehicle.maker, e.vehicle.model, e.vehicle.trim]))}
              sideSlot={`est-side-map-${e.id}`}
              topSlot={`est-top-map-${e.id}`}
            />
            {canMove && e.lines.length > 1 && (
              <form
                id="est-order"
                action={estimateAction}
                className="my-2 scroll-mt-24 flex flex-wrap items-center gap-2 text-xs text-[var(--muted)]"
              >
                <Hidden roId={roId} id={eid} intent="lineOrder" />
                <input type="hidden" name="dir" value="sort" />
                <SubmitButton variant="secondary">번호순으로 정렬</SubmitButton>
                {/* 설명은 늘 펼쳐 두지 않고 ? 도움말로(대표 2026-12-04) */}
                <HelpButton
                  topic={{ kind: "field", id: "est.lineOrder" }}
                  name="번호순으로 정렬"
                />
              </form>
            )}
            {mismBlock > 0 && (
              <p className="my-2 rounded-md border border-[var(--danger)] px-3 py-2 text-sm text-[var(--danger)]">
                부위 번호가 없는 줄이 <b>{mismBlock}개</b> 있습니다(기타만 번호
                없이 둘 수 있음). 빨간 줄에서 번호를 고르세요. 이것은 검토 요청
                전에 고쳐야 합니다.
              </p>
            )}
            {mism.size - mismBlock > 0 && (
              <p className="my-2 rounded-md border border-[var(--warn)] bg-[var(--warn-soft)] px-3 py-2 text-sm text-[var(--warn)]">
                이름의 부위와 번호가 달라 보이는 줄이{" "}
                <b>{mism.size - mismBlock}개</b> 있습니다. 노란 줄을 확인해
                보세요. 맞으면 그대로 두어도 검토 요청은 됩니다. 고치려면
                &apos;이 번호로 옮기기&apos;를 누르세요(금액·승인은 그대로).
              </p>
            )}
            {/* 표를 내려 큰 그림이 안 보일 때 좁은 화면에서 작은 그림이 붙는 자리(대표 2026-12-04) */}
            <div
              id={`est-top-map-${e.id}`}
              className="sticky top-14 z-10 xl:hidden"
            />
            <div className="overflow-x-auto" id={`est-lines-${e.id}`}>
              <table className="est-lines w-full text-sm">
                <thead className="text-left text-xs text-[var(--muted)]">
                  <tr>
                    {canMove && (
                      <th className="w-7 py-1.5 pr-1 font-medium">
                        <span className="sr-only">순서</span>
                      </th>
                    )}
                    <th className="py-1.5 pr-2 font-medium">구분</th>
                    <th className="py-1.5 pr-2 font-medium">항목</th>
                    <th className="py-1.5 pr-2 font-medium">코드</th>
                    <th className="py-1.5 pr-2 text-right font-medium">수량</th>
                    <th className="py-1.5 pr-2 text-right font-medium">단가</th>
                    <th className="py-1.5 pr-2 text-right font-medium">
                      부품 계
                    </th>
                    <th className="py-1.5 pr-2 text-right font-medium">공임</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--line)]">
                  {e.lines.map((l, i) => {
                    // 같은 번호 묶음의 첫 줄·끝 줄(▲▼는 같은 번호 안에서만 움직인다). 묶음 사이는 진한 선
                    const first =
                      i === 0 ||
                      (e.lines[i - 1].damageId ?? null) !==
                        (l.damageId ?? null);
                    const last =
                      i === e.lines.length - 1 ||
                      (e.lines[i + 1].damageId ?? null) !==
                        (l.damageId ?? null);
                    return (
                      <tr
                        key={l.id}
                        id={`line-${l.id}`}
                        className={`scroll-mt-24 align-top transition-colors ${first && i > 0 ? "border-t-2 border-t-[var(--line-strong)]" : ""}`}
                        data-damage={l.damageId ?? undefined}
                      >
                        {canMove && (
                          <td className="line-order py-1.5 pr-1">
                            <LineOrder
                              lineId={l.id}
                              roId={roId}
                              eid={eid}
                              up={!first}
                              down={!last}
                            />
                          </td>
                        )}
                        <td className="est-cat py-1.5 pr-2 whitespace-nowrap">
                          <CategoryPick
                            l={l}
                            roId={roId}
                            eid={eid}
                            can={canRecat}
                          />
                          <span className="block text-xs text-[var(--muted)]">
                            {
                              ESTIMATE_KIND[
                                l.payer as keyof typeof ESTIMATE_KIND
                              ]
                            }
                          </span>
                        </td>
                        <td className="est-name py-1.5 pr-2">
                          <LineDamage
                            no={lineNoOf(l)}
                            tag={l.damageId ? dmgTags.get(l.damageId) : undefined}
                            l={l}
                            damages={damages}
                            m={mism.get(l.id)}
                            roId={roId}
                            eid={eid}
                            canMove={canMove}
                            draft={draft}
                          />
                          {sheet && l.damageId && l.laborCode?.startsWith("SHT-") && dmgById.get(l.damageId) && (() => {
                            const d = dmgById.get(l.damageId!)!;
                            const g = sheetWonOf(sheet, d);
                            return draft ? (
                              <SheetGradePick action={estimateAction} roId={roId} estimateId={eid} lineId={l.id} current={g.tier.k} won={d.sheetWon} tiers={sheetTiers} />
                            ) : (
                              <span className="block text-xs text-[var(--muted)]">판금 {g.tier.name}</span>
                            );
                          })()}
                          {draft ? (
                            <details>
                              <summary className="cursor-pointer">
                                {sideText(l.name)}
                              </summary>
                              <AssistForm
                                id={`est-l-${l.id}`}
                                action={estimateAction}
                                fresh={freshLines[l.id]}
                                className="mt-2 space-y-3 rounded-md border border-[var(--line)] p-3"
                              >
                                <Hidden roId={roId} id={eid} intent="line" />
                                <input
                                  type="hidden"
                                  name="lineId"
                                  value={l.id}
                                />
                                <LineFields
                                  l={l}
                                  kind={e.kind}
                                  pick={pick}
                                  part={partCtx}
                                  damages={damages}
                                  aliases={aliases}
                                />
                                <SubmitButton>이 항목 저장</SubmitButton>
                              </AssistForm>
                              <form action={estimateAction} className="mt-1">
                                <Hidden
                                  roId={roId}
                                  id={eid}
                                  intent="removeLine"
                                />
                                <input
                                  type="hidden"
                                  name="lineId"
                                  value={l.id}
                                />
                                <SubmitButton variant="danger">
                                  이 항목 지우기
                                </SubmitButton>
                              </form>
                            </details>
                          ) : (
                            sideText(l.name)
                          )}
                          {l.note === LEARNED_NOTE && (
                            // 차종별 배운 줄(대표 2026-12-24 '바로 넣고 배운 줄 딱지'): 필요 없으면 지우면 되고, 같은 차종에서 두 번 지우면 꺼짐
                            <Link
                              href="/settings/estimate-rules#learned"
                              className="ml-1 rounded border border-[var(--accent)] px-1 text-xs text-[var(--accent)]"
                              data-tip="같은 차종 지난 견적에서 손으로 더한 줄이라 저절로 넣었습니다. 필요 없으면 지우세요(같은 차종에서 두 번 지우면 다음부터 넣지 않음)"
                            >
                              배운 줄
                            </Link>
                          )}
                          {autoDiff?.extra.has(l.id) && (
                            // 자동 견적에 없던 손으로 더한 줄 → 규칙으로(대표 2026-12-07)
                            <Link
                              href={`/settings/estimate-rules/new?line=${l.id}`}
                              className="ml-1 text-xs text-[var(--accent)] hover:underline"
                              data-tip="다음 견적부터 이 줄이 저절로 들어가게 견적 자동 규칙으로 저장(대표 아닌 직원은 요청)"
                            >
                              ＋규칙으로
                            </Link>
                          )}
                          {partLike.get(l.id) && (
                            // 부품 같은 공임 줄(대표 2026-12-04): 같은 자리에서 등록 품목을 붙인 부품 줄로 바꾼다
                            <form
                              action={estimateAction}
                              className="my-1 flex flex-wrap items-center gap-2 rounded border border-[var(--warn)] bg-[var(--warn-soft)] px-2 py-1 text-xs text-[var(--warn)]"
                            >
                              <Hidden roId={roId} id={eid} intent="toPart" />
                              <input type="hidden" name="lineId" value={l.id} />
                              <input
                                type="hidden"
                                name="itemId"
                                value={partLike.get(l.id)!.id}
                              />
                              <span>
                                혹시 부품인가요? 등록 품목{" "}
                                <b>{partLike.get(l.id)!.name}</b>과 이름이
                                같습니다. 공임이 맞으면 그대로 두세요
                              </span>
                              <button
                                type="submit"
                                className={`${buttonClass("primary")} h-8! min-h-0! px-2.5! text-xs`}
                              >
                                부품 줄로 바꾸기
                              </button>
                            </form>
                          )}
                          {(l.warrantyWon != null || (draft && rwMode)) && (
                            // 보증 재작업 줄(대표 2026-12-07): 0원, 원래 금액은 따로 남는다
                            <span className="my-0.5 flex flex-wrap items-center gap-1.5 text-xs">
                              {l.warrantyWon != null && (
                                <Badge tone="warn">
                                  보증 0원 · 원래 {won(l.category === "part" ? l.qty * l.warrantyWon : l.warrantyWon)}
                                </Badge>
                              )}
                              {draft && rwMode && (
                                <form action={lineWarrantyAction} className="inline">
                                  <input type="hidden" name="roId" value={roId} />
                                  <input type="hidden" name="estimateId" value={eid} />
                                  <input type="hidden" name="lineId" value={l.id} />
                                  <input type="hidden" name="on" value={l.warrantyWon != null ? "0" : "1"} />
                                  <button type="submit" className={`${buttonClass("secondary")} h-7! min-h-0! px-2! text-xs`}>
                                    {l.warrantyWon != null ? "유상으로" : "보증(0원)으로"}
                                  </button>
                                </form>
                              )}
                            </span>
                          )}
                          {l.partNo && (
                            <span className="block text-xs text-[var(--muted)]">
                              부품번호 {l.partNo}
                            </span>
                          )}
                          {l.category === "part" && (l.supplierId || draft) && (
                            <span className={`block text-xs ${l.supplierId ? "text-[var(--muted)]" : "text-[var(--warn)]"}`}>
                              {l.supplierId
                                ? `주문 업체 ${lineSup.get(l.supplierId) ?? ""}`
                                : "주문 업체 안 고름: 발주 때 공장장이 고릅니다"}
                            </span>
                          )}
                          {l.category === "part" && !l.stockItemId && (
                            <span className="block text-xs text-[var(--danger)]">
                              등록 품목 없음: 눌러서 부품을 고르거나 간편
                              등록하세요
                            </span>
                          )}
                        </td>
                        <td className="est-sub py-1.5 pr-2">{l.partCode}</td>
                        <td className="est-sub py-1.5 pr-2 text-right tabular-nums">
                          {l.category === "part" ? l.qty : ""}
                        </td>
                        <td
                          className={`est-sub py-1.5 pr-2 text-right tabular-nums ${l.category === "part" && !l.unitWon ? "text-[var(--danger)]" : ""}`}
                        >
                          {l.category === "part"
                            ? l.unitWon
                              ? won(l.unitWon)
                              : "단가 없음"
                            : ""}
                        </td>
                        <td className="est-amt py-1.5 pr-2 text-right tabular-nums">
                          {l.category === "part" ? won(l.qty * l.unitWon) : ""}
                        </td>
                        <td className="est-amt py-1.5 pr-2 text-right tabular-nums">
                          {l.category === "part" ? "" : won(l.laborWon)}
                          {l.laborMinutes > 0 && !rc.partner && (
                            <span className="block whitespace-nowrap text-xs text-[var(--muted)]">
                              {fmtMinutes(l.laborMinutes)}
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot className="border-t-2 border-[var(--line-strong)] text-sm">
                  {rwMode && warrantyLoss(e.lines) > 0 && (
                    <tr>
                      <td colSpan={canMove ? 8 : 7} className="py-1.5 pr-2 text-right text-[var(--warn)]">
                        보증 재작업({REWORK_MODES[rwMode]}) · 받지 않는 금액 {won(warrantyLoss(e.lines))}(부가세 별도)
                      </td>
                    </tr>
                  )}
                  <tr>
                    <td
                      colSpan={canMove ? 6 : 5}
                      className="py-1.5 pr-2 text-right"
                    >
                      부품 · 공임
                    </td>
                    <td className="py-1.5 pr-2 text-right tabular-nums">
                      {won(t.parts)}
                    </td>
                    <td className="py-1.5 pr-2 text-right tabular-nums">
                      {won(t.labor)}
                    </td>
                  </tr>
                  <tr>
                    <td
                      colSpan={canMove ? 7 : 6}
                      className="py-1 pr-2 text-right"
                    >
                      계
                    </td>
                    <td className="py-1 pr-2 text-right tabular-nums">
                      {won(t.sum)}
                    </td>
                  </tr>
                  <tr>
                    <td
                      colSpan={canMove ? 7 : 6}
                      className="py-1 pr-2 text-right"
                    >
                      부가가치세(10%)
                    </td>
                    <td className="py-1 pr-2 text-right tabular-nums">
                      {won(t.vat)}
                    </td>
                  </tr>
                  <tr className="font-bold">
                    <td
                      colSpan={canMove ? 7 : 6}
                      className="py-1.5 pr-2 text-right"
                    >
                      총액
                    </td>
                    <td className="py-1.5 pr-2 text-right tabular-nums">
                      {won(t.total)}원
                      <span className="block text-xs font-normal text-[var(--muted)]">
                        {koMoney(t.total)}
                      </span>
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
            {draft && (
              <details
                id="est-add"
                className="mt-3 scroll-mt-20"
                open={!!partFocus}
              >
                <summary className="cursor-pointer text-sm font-semibold text-[var(--accent)]">
                  + 부품 넣기(차종 맞춤 찾기·없으면 Enter로 간편 등록)
                </summary>
                <AssistForm
                  id={`est-part-${eid}`}
                  action={estimateAction}
                  className="mt-3 space-y-3 rounded-md border border-[var(--line)] p-3"
                >
                  {partFocus && error && <ErrorBox message={error} />}
                  <Hidden roId={roId} id={eid} intent="line" />
                  <input type="hidden" name="category" value="part" />
                  <input type="hidden" name="payer" value={e.kind} />
                  <input type="hidden" name="partFocus" value="1" />
                  <PartPick
                    {...partCtx}
                    aliases={aliases}
                    sources={PART_SOURCES}
                    ownName
                    autoFocus={!!partFocus}
                  />
                  <div className="grid gap-3 md:grid-cols-3">
                    <NumberField
                      help="est.qty"
                      name="qty"
                      unit="개"
                      min={1}
                      max={99}
                      defaultValue={1}
                    />
                    <NumberField
                      help="est.unitWon"
                      name="unitWon"
                      unit="원"
                      min={0}
                      defaultValue={null}
                    />
                    <RadioRow
                      help="est.unitVat"
                      name="unitVat"
                      defaultValue="excluded"
                      options={[
                        { value: "excluded", label: "부가세 별도" },
                        { value: "included", label: "부가세 포함" },
                      ]}
                    />
                  </div>
                  <SelectField
                    help="est.partCode"
                    name="partCode"
            short
                    defaultValue=""
                    placeholder="품목에서 저절로"
                    options={opts(PART_CODES)}
                  />
                  <SubmitButton>넣기</SubmitButton>
                </AssistForm>
              </details>
            )}
            {draft && (
              <details className="mt-3" id="new-part">
                <summary className="cursor-pointer text-sm font-semibold text-[var(--accent)]">
                  + 목록에 없는 부위 넣기(임시 부위: 이름·위치·공임 한 번에)
                </summary>
                <AssistForm
                  id={`est-np-${eid}`}
                  action={estimateAction}
                  className="mt-3 space-y-3 rounded-md border border-[var(--line)] p-3"
                >
                  <Hidden roId={roId} id={eid} intent="newPart" />
                  <TextField help="est.newPartName" name="newName" required />
                  <AliasHint
                    field="newName"
                    mode="sub"
                    aliases={aliases}
                    subs={Object.fromEntries(
                      BODY_PARTS.map((b) => [b.id, subPartsOf(subExtras, b.id)]),
                    )}
                  />
                  <PartPicker
                    noSub
                    car={carOf(e.vehicle)}
                    others={damageFills(damages, true)}
                  />
                  <LineFields
                    kind={e.kind}
                    pick={pick}
                    part={partCtx}
                    damages={damages}
                    aliases={aliases}
                    newPart
                  />
                  <CheckGroup
                    help="est.newPartForce"
                    name="force"
                    options={[
                      {
                        value: "1",
                        label:
                          "이름에 다른 부위 낱말이 들어 있어도 그대로 넣기",
                      },
                    ]}
                  />
                  <SubmitButton>새 부위와 줄 넣기</SubmitButton>
                </AssistForm>
              </details>
            )}
            {draft && (
              <details className="mt-3">
                <summary className="cursor-pointer text-sm font-semibold text-[var(--accent)]">
                  + 공임·외주·기타 항목 넣기(기준표에서 고르거나 직접 적기)
                </summary>
                <AssistForm
                  id={`est-new-${eid}`}
                  action={estimateAction}
                  className="mt-3 space-y-3 rounded-md border border-[var(--line)] p-3"
                >
                  <Hidden roId={roId} id={eid} intent="line" />
                  <LineFields
                    kind={e.kind}
                    pick={pick}
                    part={partCtx}
                    damages={damages}
                    aliases={aliases}
                  />
                  <SubmitButton>넣기</SubmitButton>
                </AssistForm>
              </details>
            )}
          </Card>
        </div>

        <div className="space-y-4 xl:sticky xl:top-[4.5rem]">
          {!!autoDiff?.missing.length && (
            <Card
              title="자동 규칙 줄인데 없음"
              help={{ kind: "panel", id: "est.autoDiff" }}
            >
              <ul className="space-y-1.5 text-sm">
                {autoDiff.missing.map((m) => (
                  <li
                    key={m.key}
                    className="flex flex-wrap items-center gap-2"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="text-[var(--muted)]">
                        {partName(
                          damages.find((d) => d.id === m.damageId)?.part ?? "",
                          null,
                        )}{" "}
                        ·
                      </span>{" "}
                      {m.name}
                    </span>
                    <form action={dropFromEstimateAction}>
                      <input type="hidden" name="ruleId" value={m.rules[0].ruleId} />
                      <input type="hidden" name="target" value={m.rules[0].target} />
                      <input
                        type="hidden"
                        name="back"
                        value={`/repairs/${roId}/estimate/${eid}`}
                      />
                      <SubmitButton variant="secondary">
                        {can(user, "settings.edit")
                          ? "다음부터 안 넣기"
                          : "안 넣기 요청"}
                      </SubmitButton>
                    </form>
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-xs text-[var(--muted)]">
                이 견적에 다시 넣으려면 아래 &lsquo;공임·외주·기타 항목 넣기&rsquo;에서
                고르세요.
              </p>
            </Card>
          )}
          {estSug.length > 0 && (
            <Card
              title="배운 견적 줄 후보"
              help={{ kind: "panel", id: "est.learned" }}
            >
              <p className="mb-2 text-xs text-[var(--muted)]">
                같은 테크베이 요청에 지난번들에 함께 넣은 줄인데 이 견적에는
                없습니다. 필요하면 &lsquo;더하기&rsquo;를 누르세요(추천일 뿐,
                검토 요청은 됩니다).
              </p>
              <ul className="space-y-1.5 text-sm">
                {estSug.map((x) => (
                  <li
                    key={`${x.d.id}-${x.p.ans}`}
                    className="flex flex-wrap items-center gap-2"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="text-[var(--muted)]">
                        요{x.no} {partName(x.d.part, null)} ·
                      </span>{" "}
                      {x.t.name}{" "}
                      <span className="text-xs text-[var(--muted)]">
                        {countText(x.p)}
                      </span>
                    </span>
                    <form action={estimateAction}>
                      <Hidden roId={roId} id={eid} intent="line" />
                      <input type="hidden" name="payer" value={e.kind} />
                      <input
                        type="hidden"
                        name="category"
                        value={x.t.category}
                      />
                      <input type="hidden" name="name" value={x.t.name} />
                      <input type="hidden" name="qty" value="1" />
                      <input
                        type="hidden"
                        name="laborCode"
                        value={x.t.laborCode ?? ""}
                      />
                      <input
                        type="hidden"
                        name="laborMinutes"
                        value={String(x.t.minutes ?? 0)}
                      />
                      <input type="hidden" name="damageId" value={x.d.id} />
                      <SubmitButton variant="secondary">더하기</SubmitButton>
                    </form>
                  </li>
                ))}
              </ul>
            </Card>
          )}
          <Card title="검토·발급" help={{ kind: "panel", id: "est.flow" }}>
            <div className="space-y-3 text-sm">
              <p>
                검토자: <b>{ROLE_LABEL[reviewer]}</b>{" "}
                <span className="text-[var(--muted)]">
                  (전결 규정, 총액 {won(e.totalWon)}원)
                </span>
              </p>
              {e.status === "draft" &&
                (issues.length ? (
                  <div className="rounded-md border border-[var(--warn)] bg-[var(--warn-soft)] px-3 py-2.5">
                    <p className="font-semibold text-[var(--warn)]">
                      아직 검토를 요청할 수 없습니다({issues.length}건)
                    </p>
                    <ul className="mt-1 space-y-0.5">
                      {issues.map((i) => (
                        <li key={i.msg}>⚠ {i.msg}</li>
                      ))}
                    </ul>
                  </div>
                ) : (
                  <p className="rounded-md border border-[var(--line)] bg-[var(--ok-soft)] px-3 py-2 text-[var(--ok)]">
                    검토를 요청할 수 있습니다.
                  </p>
                ))}
              {e.status === "draft" && hints.length > 0 && (
                <div className="rounded-md border border-[var(--line)] px-3 py-2 text-xs">
                  <p className="font-semibold">
                    확인해 보세요(알림일 뿐, 검토 요청은 됩니다)
                  </p>
                  <ul className="mt-1 space-y-0.5 text-[var(--muted)]">
                    {hints.map((h) => (
                      <li key={h}>· {h}</li>
                    ))}
                  </ul>
                </div>
              )}
              {draft && (
                <>
                  {/* 견적 머리 양식을 함께 보낸다: 머리 칸(등록년월일 등)에 넣고 '머리 저장'을 안 눌러도 먼저 저장한 뒤 검토를 요청한다 */}
                  <SubmitButton
                    form={`est-h-form-${eid}`}
                    name="then"
                    value="submit"
                  >
                    검토 요청
                  </SubmitButton>
                  {!v.registeredOn && (
                    <p className="text-xs text-[var(--muted)]">
                      등록년월일은 선택 칸입니다. 비어 있으면 견적서 그 칸이
                      빈칸으로 나갑니다.
                    </p>
                  )}
                </>
              )}
              {revState && !revState.unchanged && (
                <form
                  action={estimateAction}
                  className="space-y-2 border-t border-[var(--line)] pt-3"
                >
                  <Hidden roId={roId} id={eid} intent="discard" />
                  <p className="text-xs text-[var(--muted)]">
                    고치기 취소: 이 {e.rev}차와 고친 내용을 모두 버리고{" "}
                    {revState.base.docNo}({revState.base.rev}차)로 돌아갑니다.
                    {revState.changeOrder
                      ? " 수리 건은 앞 승인대로 작업으로 돌아갑니다."
                      : revState.base.status === "void"
                        ? " 고객에게 보냈던 견적을 다시 살립니다(승인 링크 다시 열림)."
                        : ""}
                  </p>
                  <SubmitButton variant="danger">고치기 취소</SubmitButton>
                </form>
              )}
              {e.status === "review" &&
                (canReview ? (
                  <AssistForm
                    id={`est-r-${eid}`}
                    action={estimateAction}
                    className="space-y-2"
                  >
                    <input type="hidden" name="roId" value={roId} />
                    <input type="hidden" name="estimateId" value={eid} />
                    <TextAreaField
                      help="est.reviewNote"
                      name="reviewNote"
                      rows={2}
                    />
                    <div className="flex flex-wrap gap-2">
                      <SubmitButton name="intent" value="approve">
                        검토 끝(발급 가능)
                      </SubmitButton>
                      <SubmitButton
                        name="intent"
                        value="return"
                        variant="secondary"
                      >
                        되돌리기
                      </SubmitButton>
                    </div>
                  </AssistForm>
                ) : (
                  <p className="text-[var(--muted)]">
                    {ROLE_LABEL[reviewer]}의 검토를 기다립니다.
                  </p>
                ))}
              {e.status === "approved" && (
                <>
                  <p>
                    <Badge tone="ok">검토 끝</Badge> {e.reviewer}{" "}
                    {e.reviewedAt && fmtTime(e.reviewedAt)}
                  </p>
                  {missingShop.length > 0 && (
                    <p className="rounded-md border border-[var(--warn)] bg-[var(--warn-soft)] px-3 py-2">
                      ⚠{" "}
                      <Link href="/settings/shop" className="underline">
                        사업장 정보
                      </Link>
                      에 {missingShop.join("·")}{josa(missingShop.join("·"), "이")} 비어 있어 발급할 수
                      없습니다.
                    </p>
                  )}
                  {canWrite && (
                    <form action={estimateAction}>
                      <Hidden roId={roId} id={eid} intent="issue" />
                      <SubmitButton>법정 견적서 발급</SubmitButton>
                    </form>
                  )}
                </>
              )}
              {e.issuedOn && (
                <p>
                  발급 {e.issuedOn} · 유효 {e.validUntil}까지
                </p>
              )}
              {revise && (
                <form
                  action={estimateAction}
                  className="space-y-2 border-t border-[var(--line)] pt-3"
                >
                  <Hidden roId={roId} id={eid} intent="revise" />
                  <p className="text-xs text-[var(--muted)]">{revise}</p>
                  <SubmitButton variant="secondary">견적 고치기</SubmitButton>
                </form>
              )}
              {!revise &&
                e.status !== "draft" &&
                ["inspecting", "ready", "delivered"].includes(e.ro.status) && (
                  <p className="text-xs text-[var(--muted)]">
                    검사를 시작한 뒤라 견적을 고칠 수 없습니다. 고칠 곳은 최종
                    검사에서 재작업으로 돌립니다.
                  </p>
                )}
            </div>
          </Card>
          {/* 표를 내려 큰 그림이 안 보일 때 넓은 화면에서 작은 그림이 붙는 자리(대표 2026-12-04) */}
          <div
            id={`est-side-map-${e.id}`}
            className="hidden xl:block xl:empty:hidden"
          />
          {e.issuedOn && e.status !== "void" && (
            <div id="approval">
              <Card
                title="고객 승인"
                help={{ kind: "panel", id: "est.approval" }}
              >
                <Approval
                  e={e}
                  roId={roId}
                  canWrite={canWrite}
                  today={today}
                  zones={approvalZones(approvalGroups(e.lines), damages)}
                  partner={
                    e.customer.kind === "business" &&
                    (await partnerApproveOn(db))
                  }
                />
              </Card>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
