// 메뉴 찾기 칸 '전표번호 바로 가기'(대표 요청 2026-12-04: "ES-2612-0037, RO-2612-0025 같은 전표번호로 바로 가게").
// 앱의 모든 전표번호(접두어-연월-순번, 지점 서류는 RO-S2611-0005, docno.ts)를 찾는다.
// 다 적지 않아도 된다: "0037"(순번), "2612-0025"(연월-순번), "ES-37"(접두어+순번), "es26120037"(붙여 씀)도 맞는 전표를 찾는다.
// 권한: 그 전표의 메뉴·화면을 볼 수 있는 사람에게만 보인다(사이드 메뉴 권한과 같게). 개인 서류(결재·업무지시·인사평가·직원 서류)는 관련된 사람만.
import { and, desc, eq, or, sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import type { Db } from "@/db/client";
import {
  approvalDoc,
  arBill,
  tradeDoc,
  complaint,
  consultation,
  corrDoc,
  customer,
  equipmentFailure,
  estimate,
  exitCheck,
  expense,
  fundSlip,
  giftSend,
  hazardAssessment,
  incident,
  instruction,
  instructionTask,
  insuranceClaim,
  internalAudit,
  nonconformance,
  outsourceJob,
  payment,
  payrollRun,
  perfReview,
  priceQuote,
  purchaseOrder,
  purchaseReturn,
  repairOrder,
  repairStatement,
  riskItem,
  staffDocument,
  stockTransfer,
  suggestion,
  training,
  vehicle,
  workOrder,
} from "@/db/schema";
import { can, type PermKey } from "@/modules/auth/permissions";
import type { Role } from "@/modules/auth/roles";
import { DOC_PREFIXES, type DocPrefix } from "./docno";

export type DocHit = { href: string; label: string; sub: string };
type Actor = { id: string; roles: readonly Role[] };

/** 찾는 말 → 전표번호 정규식(Postgres ~). 전표번호로 볼 수 없으면 null */
export function docNoPattern(q: string): { re: string; prefix: DocPrefix | null; exact: string | null } | null {
  const s = q.toUpperCase().replace(/\s+/g, "");
  // 접두어(영문 1~2자) - 지점 코드(영문 0~2자) 숫자 [- 숫자]
  const m = /^(?:([A-Z]{1,2})-?)?([A-Z]{1,2})?-?(\d+)(?:-(\d+))?$/.exec(s);
  if (!m) return null;
  let [, pre, br, d1, d2] = m;
  // "S2611-0005"처럼 접두어 없이 지점 코드만 쓴 경우는 접두어로 보지 않는다
  if (pre && !br && /^[A-Z]{1,2}\d/.test(s) && !(DOC_PREFIXES as readonly string[]).includes(pre)) [pre, br] = [undefined as unknown as string, pre];
  if (pre && !(DOC_PREFIXES as readonly string[]).includes(pre)) return null;
  let period: string | null = null;
  let seq: string;
  if (d2 !== undefined) {
    if (d1.length > 4 || !d2.length) return null;
    period = d1;
    seq = d2;
  } else if (d1.length >= 6) {
    period = d1.slice(0, 4);
    seq = d1.slice(4);
  } else {
    // 순번만: 접두어 없이 쓰면 너무 많이 걸리지 않게 네 자리 이상(예: 0037)일 때만
    if (!pre && d1.length < 4) return null;
    seq = d1;
  }
  const n = seq.replace(/^0+/, "");
  if (!n || n.length > 6) return null;
  const seqRe = `0*${n}`;
  const periodRe = period ? `\\d*${period}` : `\\d{4}`;
  const preRe = pre ? pre : "[A-Z]{1,2}";
  const brRe = br ? br : "[A-Z]{0,2}";
  const exact = pre && period && period.length === 4 ? `${pre}-${br ?? ""}${period}-${n.padStart(4, "0")}` : null;
  return { re: `^${preRe}-${brRe}${periodRe}-${seqRe}$`, prefix: (pre as DocPrefix) ?? null, exact };
}

type Row = { docNo: string; href: string; sub: string };
type Kind = {
  prefixes: DocPrefix[];
  /** 메뉴·화면 권한(하나라도 있으면). 없으면 모든 직원 */
  perm?: PermKey[];
  find: (db: Db, m: (c: AnyPgColumn) => SQL, a: Actor) => Promise<Row[]>;
};

const LIMIT = 5;
const anyPerm = (a: Actor, ps?: PermKey[]) => !ps || ps.some((p) => can(a, p));
const plateSub = (kind: string, plate: string | null, name?: string | null) => [kind, plate, name].filter(Boolean).join(" · ");

/** 수리 건에 딸린 전표(견적·작업 지시서·정비명세서·보험 청구) */
const roChild = (
  kind: string,
  t: typeof estimate | typeof workOrder | typeof repairStatement | typeof insuranceClaim,
  href: (roId: string, id: string) => string,
): Kind["find"] =>
  async (db, m) =>
    (
      await db
        .select({ id: t.id, docNo: t.docNo, roId: t.repairOrderId, plate: vehicle.plateNo, name: customer.name })
        .from(t)
        .innerJoin(repairOrder, eq(repairOrder.id, t.repairOrderId))
        .leftJoin(vehicle, eq(vehicle.id, repairOrder.vehicleId))
        .leftJoin(customer, eq(customer.id, repairOrder.customerId))
        .where(m(t.docNo))
        .orderBy(desc(t.docNo))
        .limit(LIMIT)
    ).map((r) => ({ docNo: r.docNo, href: href(r.roId, r.id), sub: plateSub(kind, r.plate, r.name) }));

/** 번호와 화면 주소만 있으면 되는 전표 */
function plain<T extends { id: AnyPgColumn; docNo: AnyPgColumn }>(kind: string, t: T, href: (id: string) => string, title?: AnyPgColumn): Kind["find"] {
  return async (db, m) => {
    const rows = (await db
      .select({ id: t.id, docNo: t.docNo, title: title ?? sql<string | null>`null` })
      .from(t as never)
      .where(m(t.docNo))
      .orderBy(desc(t.docNo))
      .limit(LIMIT)) as { id: string; docNo: string; title: string | null }[];
    return rows.map((r) => ({ docNo: r.docNo, href: href(r.id), sub: r.title ? `${kind} · ${r.title}` : kind }));
  };
}

const KINDS: Kind[] = [
  {
    prefixes: ["CS"],
    perm: ["consult.write", "repair.write"],
    find: async (db, m) =>
      (
        await db
          .select({ id: consultation.id, docNo: consultation.docNo, plate: vehicle.plateNo, name: customer.name })
          .from(consultation)
          .leftJoin(vehicle, eq(vehicle.id, consultation.vehicleId))
          .leftJoin(customer, eq(customer.id, consultation.customerId))
          .where(m(consultation.docNo))
          .orderBy(desc(consultation.docNo))
          .limit(LIMIT)
      ).map((r) => ({ docNo: r.docNo, href: `/consults/${r.id}`, sub: plateSub("상담", r.plate, r.name) })),
  },
  // 수리 건은 차량번호 바로 가기처럼 모든 직원(기술자도 차를 찾아 작업 지시서로 감)
  {
    prefixes: ["RO"],
    find: async (db, m) =>
      (
        await db
          .select({ id: repairOrder.id, docNo: repairOrder.docNo, plate: vehicle.plateNo, name: customer.name })
          .from(repairOrder)
          .leftJoin(vehicle, eq(vehicle.id, repairOrder.vehicleId))
          .leftJoin(customer, eq(customer.id, repairOrder.customerId))
          .where(m(repairOrder.docNo))
          .orderBy(desc(repairOrder.docNo))
          .limit(LIMIT)
      ).map((r) => ({ docNo: r.docNo, href: `/repairs/${r.id}`, sub: plateSub("수리 건", r.plate, r.name) })),
  },
  { prefixes: ["ES"], find: roChild("견적서", estimate, (ro, id) => `/repairs/${ro}/estimate/${id}`) },
  { prefixes: ["WO"], find: roChild("작업 공정", workOrder, (_ro, id) => `/work/${id}`) },
  { prefixes: ["IV"], find: roChild("정비명세서", repairStatement, (ro) => `/repairs/${ro}/statement`) },
  { prefixes: ["CH"], perm: ["claim.desk", "claim.money", "money.view"], find: roChild("보험 청구", insuranceClaim, (ro) => `/repairs/${ro}/claim`) },
  {
    prefixes: ["PM"],
    perm: ["money.view"],
    find: async (db, m) =>
      (
        await db
          .select({ docNo: payment.docNo, roId: payment.repairOrderId, billId: payment.billId, plate: vehicle.plateNo })
          .from(payment)
          .leftJoin(repairOrder, eq(repairOrder.id, payment.repairOrderId))
          .leftJoin(vehicle, eq(vehicle.id, repairOrder.vehicleId))
          .where(m(payment.docNo))
          .orderBy(desc(payment.docNo))
          .limit(LIMIT)
      ).map((r) => ({
        docNo: r.docNo,
        href: r.roId ? `/money/ro/${r.roId}` : r.billId ? `/money/accounts/bills/${r.billId}` : "/money",
        sub: plateSub("입금 전표", r.plate),
      })),
  },
  { prefixes: ["BL"], perm: ["money.view"], find: plain("거래처 청구서", arBill, (id) => `/money/accounts/bills/${id}`) },
  { prefixes: ["TS"], perm: ["money.view"], find: plain("거래명세서", tradeDoc, (id) => `/money/accounts/trade-docs/${id}`) },
  { prefixes: ["PO"], perm: ["purchase.order", "purchase.receive", "purchase.invoice"], find: plain("발주서", purchaseOrder, (id) => `/purchases/${id}`) },
  { prefixes: ["PR"], perm: ["purchase.order", "purchase.receive", "purchase.invoice"], find: plain("반품 전표", purchaseReturn, (id) => `/purchases/returns/${id}`) },
  { prefixes: ["OS"], perm: ["purchase.order", "outsource.notice"], find: plain("외주 의뢰서", outsourceJob, (id) => `/outsource/${id}`) },
  { prefixes: ["ST"], perm: ["stock.manage"], find: plain("재고 이동", stockTransfer, (id) => `/stock/transfers/${id}`) },
  { prefixes: ["QT"], perm: ["stock.manage", "supplier.manage"], find: plain("견적서 일괄 등록", priceQuote, (id) => `/stock/import/${id}`) },
  { prefixes: ["EX"], perm: ["expense.draft", "expense.pay"], find: plain("지출 결의서", expense, (id) => `/money/expenses/${id}`) },
  { prefixes: ["FS"], perm: ["money.close_month"], find: plain("자금 전표", fundSlip, () => `/money/books`) },
  { prefixes: ["GF"], perm: ["gift.view"], find: plain("기프티콘 발송", giftSend, () => `/gifts`) },
  // 결재 문서(문서 개정 요청·근태·재직증명서·월간 경영보고·공문·기록 파기): 기안자·결재선에 있는 사람·대표만. 지출 결의서는 위 EX
  {
    prefixes: ["R", "LV", "EC", "MR", "OL", "PG"],
    find: async (db, m, a) => {
      const mine = a.roles.includes("owner")
        ? sql`true`
        : or(eq(approvalDoc.drafterId, a.id), sql`exists (select 1 from jsonb_array_elements(${approvalDoc.steps}) s where s->'candidates' ? ${a.id} or s->'doneBy' ? ${a.id})`)!;
      return (
        await db
          .select({ id: approvalDoc.id, docNo: approvalDoc.docNo, title: approvalDoc.title })
          .from(approvalDoc)
          .where(and(m(approvalDoc.docNo), sql`${approvalDoc.docNo} !~ '^EX-'`, mine))
          .orderBy(desc(approvalDoc.docNo))
          .limit(LIMIT)
      ).map((r) => ({ docNo: r.docNo, href: `/approvals/${r.id}`, sub: `결재 · ${r.title}` }));
    },
  },
  { prefixes: ["CP"], find: plain("불만·보증", complaint, (id) => `/complaints/${id}`) },
  { prefixes: ["NC"], find: plain("부적합", nonconformance, (id) => `/nc/${id}`) },
  { prefixes: ["RK"], find: plain("리스크·기회", riskItem, (id) => `/risks/${id}`) },
  { prefixes: ["IA"], perm: ["audit.manage", "audit.approve"], find: plain("내부 심사", internalAudit, (id) => `/audits/${id}`) },
  {
    prefixes: ["RC"],
    perm: ["corr.write"],
    find: async (db, m) =>
      (await db.select({ id: corrDoc.id, docNo: corrDoc.no, title: corrDoc.title }).from(corrDoc).where(m(corrDoc.no)).orderBy(desc(corrDoc.no)).limit(LIMIT)).map((r) => ({
        docNo: r.docNo,
        href: `/corr/${r.id}`,
        sub: `공문 · ${r.title}`,
      })),
  },
  { prefixes: ["HA"], find: plain("위험성평가", hazardAssessment, (id) => `/hazards/${id}`) },
  { prefixes: ["AC"], find: plain("사고·아차사고", incident, (id) => `/incidents/${id}`) },
  { prefixes: ["EF"], perm: ["equip.check", "equip.manage"], find: plain("설비 고장", equipmentFailure, (id) => `/equipment/failures/${id}`) },
  { prefixes: ["SG"], find: plain("개선 제안", suggestion, (id) => `/suggestions/${id}`, suggestion.title) },
  // 업무지시: 지시한 사람·받은 사람·전달한 사람·대표만(업무지시 화면과 같게)
  {
    prefixes: ["WI"],
    find: async (db, m, a) => {
      const mine = a.roles.includes("owner")
        ? sql`true`
        : or(
            eq(instruction.issuedBy, a.id),
            sql`exists (select 1 from ${instructionTask} t where t.instruction_id = ${instruction.id} and (t.assignee_id = ${a.id} or t.from_user_id = ${a.id}))`,
          )!;
      return (
        await db.select({ id: instruction.id, docNo: instruction.docNo, title: instruction.title }).from(instruction).where(and(m(instruction.docNo), mine)).orderBy(desc(instruction.docNo)).limit(LIMIT)
      ).map((r) => ({ docNo: r.docNo, href: `/tasks/${r.id}`, sub: `업무지시 · ${r.title}` }));
    },
  },
  { prefixes: ["TR"], find: plain("교육 훈련", training, (id) => `/training/${id}`, training.title) },
  // 인사평가: 평가하는 사람·확정하는 사람, 본인은 작성 중이 아닐 때만(getReview와 같게)
  {
    prefixes: ["PE"],
    find: async (db, m, a) => {
      const staff = can(a, "review.write") || can(a, "review.confirm");
      const mine = staff ? sql`true` : and(eq(perfReview.userId, a.id), sql`${perfReview.status} <> 'draft'`)!;
      return (await db.select({ id: perfReview.id, docNo: perfReview.docNo }).from(perfReview).where(and(m(perfReview.docNo), mine)).orderBy(desc(perfReview.docNo)).limit(LIMIT)).map((r) => ({
        docNo: r.docNo,
        href: `/reviews/${r.id}`,
        sub: "인사평가",
      }));
    },
  },
  { prefixes: ["RT"], perm: ["staff.roster", "staff.assess"], find: plain("퇴직 처리", exitCheck, (id) => `/staff/exit/${id}`) },
  {
    prefixes: ["PY"],
    perm: ["payroll.view"],
    find: async (db, m) =>
      (await db.select({ docNo: payrollRun.docNo, ym: payrollRun.ym }).from(payrollRun).where(m(payrollRun.docNo)).orderBy(desc(payrollRun.docNo)).limit(LIMIT)).map((r) => ({
        docNo: r.docNo,
        href: `/payroll/${r.ym}`,
        sub: `급여대장 · ${r.ym}`,
      })),
  },
  // 직원 서류(근로계약서·서약서 등): 본인과 직원 명부 담당만
  {
    prefixes: ["LC", "PL"],
    find: async (db, m, a) => {
      const mine = can(a, "staff.roster") ? sql`true` : eq(staffDocument.userId, a.id);
      return (await db.select({ id: staffDocument.id, docNo: staffDocument.docNo }).from(staffDocument).where(and(m(staffDocument.docNo), mine)).orderBy(desc(staffDocument.docNo)).limit(LIMIT)).map((r) => ({
        docNo: r.docNo,
        href: `/staff/docs/${r.id}`,
        sub: "직원 서류",
      }));
    },
  },
];

/** 전표번호로 찾기. 맞는 번호를 그대로 적었으면 그 전표가 맨 앞 */
export async function docFind(db: Db, q: string, a: Actor): Promise<DocHit[]> {
  const p = docNoPattern(q);
  if (!p) return [];
  const m = (c: AnyPgColumn) => sql`${c} ~ ${p.re}`;
  const kinds = KINDS.filter((k) => (!p.prefix || k.prefixes.includes(p.prefix)) && anyPerm(a, k.perm));
  const rows = (await Promise.all(kinds.map((k) => k.find(db, m, a)))).flat();
  // 최근 전표가 위(연월·순번 큰 것), 그대로 적은 번호는 맨 앞
  const key = (d: string) => d.replace(/^[A-Z]+-[A-Z]*/, "");
  rows.sort((x, y) => Number(y.docNo === p.exact) - Number(x.docNo === p.exact) || key(y.docNo).localeCompare(key(x.docNo)));
  return rows.slice(0, 8).map((r) => ({ href: r.href, label: r.docNo, sub: r.sub }));
}
