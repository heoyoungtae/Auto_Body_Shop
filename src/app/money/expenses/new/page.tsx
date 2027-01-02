import { SupplierPicker } from "../../../stock/supplier-picker";
import Link from "@/app/_link";
import { getDb } from "@/db/runtime";
import { can } from "@/modules/auth/permissions";
import { expenseSources, getExpense, sourceOf } from "@/modules/money/expense";
import {
  EVIDENCE_KINDS,
  EXP_CATEGORIES,
  EXP_PAY_METHODS,
  SOURCE_KINDS,
  vatOf,
} from "@/modules/money/rules";
import { listSuppliers } from "@/modules/purchase/supplier";
import { seoulDate } from "@/modules/platform/time";
import { AssistForm } from "../../../_assist";
import {
  CheckGroup,
  DateField,
  NumberField,
  SelectField,
  TextAreaField,
  TextField,
} from "../../../_input";
import { requireUser } from "../../../_lib/session";
import { SubmitButton } from "../../../_submit";
import { Badge, Card, ErrorBox, PageTitle } from "../../../_ui";
import { createExpenseAction } from "../../actions";
import { EvidenceFiles } from "../../evidence-files";
import { SettleInvoice } from "./settle-invoice";
import { AssetRows } from "../../asset-rows";
import { EventFields } from "../../event-fields";
import { EVENT_KINDS, staffEventKey } from "@/modules/money/rules";
import { loadPolicy, type PolicyKey } from "@/modules/platform/policy";
import { ShowWhen } from "../../../consults/show-when";
import { assetOptions, leaseFeePrefill } from "@/modules/asset/service";
import { lastToolPrice } from "@/modules/equipment/tools";
import { expensePrefill } from "@/modules/bank/service";
import { listUsers } from "@/modules/auth/service";
import { FX_CATEGORIES } from "@/modules/purchase/rules";
import { freshenSupplierNts, ntsBad, ntsLabel, ntsOfSuppliers, ntsWarning } from "@/modules/purchase/supplier-nts";
import { NtsWarn } from "../../../suppliers/nts-warn";
import { EQ_KINDS } from "@/modules/equipment/rules";
import { josa } from "@/modules/platform/josa";

const won = (n: number) => `${n.toLocaleString("ko-KR")}원`;
const opts = (o: Record<string, string>) =>
  Object.entries(o).map(([value, label]) => ({ value, label }));

/** 지출 결의서 쓰기(F-12-01). ?src=po:<id> 근거 전표에서, ?from=<id> 반려된 결의서에서 불러온다 */
export default async function NewExpensePage({
  searchParams,
}: {
  searchParams: Promise<{ src?: string; from?: string; error?: string; p?: string | string[]; lease?: string; tool?: string; qty?: string; tx?: string }>;
}) {
  const q = await searchParams;
  const user = await requireUser();
  if (!can(user, "expense.draft"))
    return (
      <p className="text-sm text-[var(--muted)]">
        지출 결의서는 공장장·회계 담당·대표가 씁니다.
      </p>
    );
  const db = await getDb();
  const [kind, sid] = (q.src ?? "").split(":");
  const pick = (Array.isArray(q.p) ? q.p : q.p ? [q.p] : []).filter(Boolean);
  let srcError = "";
  const src = kind && sid ? await sourceOf(db, kind, sid, pick).catch((e: Error) => ((srcError = e.message), null)) : null;
  const old = q.from
    ? ((await getExpense(db, user, q.from).catch(() => null))?.e ?? null)
    : null;
  // 빌린 장비 사용료(?lease=kind:id): 업체·금액·용도를 계약에서 채운다
  const [lk, lid] = (q.lease ?? "").split(":");
  const lease = (lk === "fixture" || lk === "equipment") && lid ? await leaseFeePrefill(db, lk, lid).catch(() => null) : null;
  // 치공구 안전재고 부족(?tool=품명&qty=수량): 계정 '설비·공구', 대장 줄(치공구), 용도, 직전 단가로 공급가를 채운다
  const toolPick = !src && !old && !lease && !q.tx && q.tool?.trim() ? { name: q.tool.trim().slice(0, 100), qty: Math.min(50, Math.max(1, Number(q.qty) || 1)) } : null;
  const toolLast = toolPick ? await lastToolPrice(db, toolPick.name) : null;
  // 통장 출금·카드 승인·홈택스 매입(?tx=거래): 받는 곳·금액·결제 방법·승인번호·날짜를 그 거래에서 채운다(다시 치지 않음)
  const txPre = !src && !old && !lease && !toolPick && q.tx ? await expensePrefill(db, user, q.tx) : null;
  const sources = src || old || lease || toolPick || txPre ? [] : await expenseSources(db);
  const [assetOpts, staff] = src ? [[], []] : await Promise.all([assetOptions(db), listUsers(db)]);
  const people = staff.filter((u) => u.active && !u.retiredOn).map((u) => ({ value: u.id, label: u.name }));
  const fxCats = Object.entries(FX_CATEGORIES).map(([value, label]) => ({ value, label }));
  const eqKinds = Object.entries(EQ_KINDS).map(([value, k]) => ({ value, label: k.label }));
  const defaultEqManager = staff.find((u) => u.roles.includes("plant_manager"))?.id;
  const defaultFxManager = staff.find((u) => u.roles.includes("accounting"))?.id;
  const sups = await listSuppliers(db, "registered");
  // 휴·폐업 업체 경고: 고른 업체는 돈을 주기 전에 국세청 결과를 새로(7일 지났으면), 목록은 저장된 결과로
  const srcNts = src?.supplierId ? await freshenSupplierNts(db, src.supplierId) : null;
  const listNts = sources.length ? await ntsOfSuppliers(db, sources.map((x) => x.supplierId)) : new Map();
  const pol = await loadPolicy(db);
  const staffTable = Object.entries(EVENT_KINDS)
    .filter(([, k]) => k.staff)
    .map(([kind, k]) => ({ kind, label: k.label, won: pol[staffEventKey(kind as keyof typeof EVENT_KINDS) as PolicyKey] ?? 0 }));
  const oldEvent = old?.event ?? null;
  const ev = (target: "client" | "staff") => <EventFields target={target} people={people} clientMax={pol["money.event_client_max"]} staffTable={staffTable} old={oldEvent && oldEvent.target === target ? oldEvent : null} />;
  const remain = src ? src.remainWon : 0;
  const supply = src
    ? src.remainWon === src.totalWon
      ? src.supplyWon
      : Math.round(remain / 1.1)
    : (old?.supplyWon ?? lease?.supply ?? txPre?.supply ?? (toolPick && toolLast ? toolPick.qty * toolLast : null));
  const vat = src ? remain - (supply ?? 0) : (old?.vatWon ?? (lease ? vatOf(lease.supply) : (txPre?.vat ?? null)));
  const fromSrc = src
    ? `${SOURCE_KINDS[src.kind]} ${src.docNo}`
    : old
      ? `반려된 ${old.docNo}`
      : lease
        ? `${lease.a.no} 사용계약`
        : txPre
          ? txPre.from
          : undefined;
  return (
    <>
      <PageTitle
        help="expenses.new"
        sub="발주서·외주 대금은 '외상매입금·미지급금'에서 업체별로 고른 외상을 불러와 지급 결의합니다. 그 밖의 지출은 근거 전표 없이 씁니다. 승인자는 금액에 따라 전결 규정(일반 지출)이 정합니다."
      >
        지출 결의서 쓰기
      </PageTitle>
      <ErrorBox message={q.error ?? (srcError || undefined)} />
      {src && <NtsWarn text={ntsWarning(src.supplierName, srcNts)} supplierId={src.supplierId} />}
      {sources.length > 0 && (
        <Card
          title="지급 결의할 업체(외상매입금·미지급금)"
          help={{ kind: "panel", id: "exp.sources" }}
        >
          <ul className="divide-y divide-[var(--line)] text-sm">
            {sources.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center gap-2 py-2">
                <Link
                  href={`/money/expenses/new?src=${s.kind}:${s.id}`}
                  className="font-medium text-[var(--accent)]"
                >
                  {s.supplierName}
                </Link>
                {s.supplierId && ntsBad(listNts.get(s.supplierId)?.nts) && <Badge tone="danger">{ntsLabel(listNts.get(s.supplierId)?.nts)}</Badge>}
                <span>{won(s.remainWon)}</span>
                <span className="text-xs text-[var(--muted)]">{s.payables?.length ?? 0}건 · 가까운 기한 {s.on ?? "-"}</span>
                <Link href={`/money/payables/${s.id}`} className="text-xs text-[var(--accent)]">
                  골라서 내기
                </Link>
                {s.invoiceNo && (
                  <span className="text-xs text-[var(--muted)]">
                    계산서 {s.invoiceNo}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </Card>
      )}
      <Card
        title={
          src
            ? `${src.docNo} 대금 결의`
            : old
              ? `${old.docNo} 고쳐 다시 올리기`
              : lease
                ? `${lease.a.no} ${lease.a.name} 사용료 결의`
                : txPre
                  ? `${txPre.from} 결의`
                  : "근거 전표 없이 결의(임차료·공과금·소모품·설비 구입 등)"
        }
        help={{ kind: "panel", id: "exp.form" }}
      >
        <AssistForm
          id={`exp-new-${q.src ?? q.from ?? "none"}`}
          action={createExpenseAction}
          className="grid gap-3 md:grid-cols-2"
        >
          <input
            type="hidden"
            name="sourceKind"
            value={src?.kind ?? old?.sourceKind ?? "none"}
          />
          <input
            type="hidden"
            name="sourceId"
            value={src?.id ?? old?.sourceId ?? ""}
          />
          {q.src && <input type="hidden" name="src" value={q.src} />}
          {src?.kind === "settle" &&
            src.payables?.map((x) => <input key={x.id} type="hidden" name="p" value={x.id} />)}
          {src?.kind === "settle" && (
            <div className="rounded-md bg-[var(--accent-soft)] px-3 py-2 text-xs md:col-span-2">
              <p className="mb-1 font-medium">
                묶는 외상 {src.payables?.length ?? 0}건 · 합계 {won(src.totalWon)}{" "}
                <Link href={`/money/payables/${src.id}`} className="text-[var(--accent)]">
                  다시 고르기
                </Link>
              </p>
              <ul className="space-y-0.5">
                {src.payables?.map((x) => (
                  <li key={x.id}>
                    {x.sourceNo} · 입고 {x.accruedOn} · 기한 {x.dueOn} · {won(x.amountWon)}
                    {x.invoiceNo ? ` · 계산서 ${x.invoiceNo}` : ""}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {lease && (
            <>
              <input type="hidden" name="lease" value={`${lease.a.kind}:${lease.a.id}`} />
              <input type="hidden" name="leaseYm" value={lease.months[lease.months.length - 1]} />
              <p className="rounded-md bg-[var(--accent-soft)] px-3 py-2 text-xs md:col-span-2">
                {lease.a.contract?.party} 월 {won(lease.a.contract?.feeWon ?? 0)} × {lease.months.length}개월({lease.months.join(", ")}). 올리면 이 달까지 낸 것으로 적습니다.
              </p>
            </>
          )}
          {txPre && (
            <>
              <input type="hidden" name="tx" value={txPre.t.id} />
              <p className="rounded-md bg-[var(--accent-soft)] px-3 py-2 text-xs md:col-span-2">
                {txPre.from} {txPre.t.party ?? ""}
                {txPre.t.approvalNo ? ` · 승인번호 ${txPre.t.approvalNo}` : ""}. 올리면 이 거래와 이어집니다. 계정을 고르고 영수증을 붙이세요.
              </p>
            </>
          )}
          {old && <input type="hidden" name="fromId" value={old.id} />}
          {old && <input type="hidden" name="from" value={old.id} />}
          {src ? (
            <>
              <input
                type="hidden"
                name="supplierId"
                value={src.supplierId ?? ""}
              />
              <TextField
                help="exp.payeeName"
                name="payeeName"
                readOnly
                defaultValue={src.supplierName}
                from={fromSrc}
              />
            </>
          ) : (
            <>
              <SupplierPicker
                helpKey="exp.supplierId"
                canCreate={false}
                emptyLabel="협력업체 아님(비워 두기)"
                defaultValue={old?.supplierId ?? txPre?.supplierId ?? null}
                from={old || txPre?.supplierId ? fromSrc : undefined}
                suppliers={sups.map((s) => ({ id: s.id, name: s.name, status: s.status, tail: "" }))}
              />
              <TextField
                help="exp.payeeName"
                name="payeeName"
                defaultValue={old && !old.supplierId ? old.payeeName : (lease?.payee ?? txPre?.payee ?? "")}
                from={old || lease || txPre ? fromSrc : undefined}
              />
            </>
          )}
          {src ? (
            <SelectField help="exp.category" name="category" required defaultValue={src.category} placeholder="계정 고르기" from={fromSrc} options={opts(EXP_CATEGORIES)} />
          ) : (
            // 계정에 따라 아래에 칸이 붙는다: 설비·공구 → 대장 등록, 설비 수리·유지 → 수리한 비품·설비
            <div className="md:col-span-2">
              <ShowWhen
                field="category"
                initial={old?.category ?? (lease ? "rent" : toolPick ? "equipment" : "")}
                cases={{
                  equipment: <AssetRows fxCats={fxCats} eqKinds={eqKinds} users={people} defaultManager={{ fixture: defaultFxManager, equipment: defaultEqManager }} defaults={toolPick ? { name: toolPick.name, kind: "tool", qty: toolPick.qty, unitWon: toolLast } : undefined} />,
                  other: <AssetRows fxCats={fxCats} eqKinds={eqKinds} users={people} defaultManager={{ fixture: defaultFxManager, equipment: defaultEqManager }} optional />,
                  welfare: (
                    <>
                      {ev("staff")}
                      <AssetRows fxCats={fxCats} eqKinds={eqKinds} users={people} defaultManager={{ fixture: defaultFxManager, equipment: defaultEqManager }} optional />
                    </>
                  ),
                  entertain: ev("client"),
                  repair: (
                    <div className="flex flex-wrap items-end gap-3">
                      <SelectField help="asset.repairTarget" name="repairTarget" placeholder="고르지 않음" options={assetOpts} />
                      <CheckGroup help="asset.capital" name="repairCapital" options={[{ value: "1", label: "자본적 지출(내용연수 연장·가치 증가)" }]} />
                    </div>
                  ),
                }}
              >
                <SelectField help="exp.category" name="category" required defaultValue={old?.category ?? (lease ? "rent" : toolPick ? "equipment" : "")} placeholder="계정 고르기" from={old || lease ? fromSrc : undefined} options={opts(EXP_CATEGORIES)} />
              </ShowWhen>
            </div>
          )}
          {src && src.split.length > 1 && (
            <p className="rounded-md bg-[var(--accent-soft)] px-3 py-2 text-xs md:col-span-2">
              {src.docNo}에 계정이 섞여 있어 품목 계정대로 나눠 잡습니다:{" "}
              {src.split.map((p) => `${EXP_CATEGORIES[p.category as keyof typeof EXP_CATEGORIES] ?? p.category} ${won(p.won)}`).join(" · ")}. 계정을 바꾸면 고른 계정 하나로 전액 잡습니다.
            </p>
          )}
          <SelectField
            help="exp.payMethod"
            name="payMethod"
            required
            defaultValue={old?.payMethod ?? txPre?.payMethod ?? "transfer"}
            from={txPre ? fromSrc : undefined}
            options={opts(EXP_PAY_METHODS)}
          />
          {src?.kind === "settle" ? (
            <SettleInvoice ourSupply={src.supplyWon} ourVat={src.totalWon - src.supplyWon} from={fromSrc} supplierId={src.supplierId ?? ""} />
          ) : (
            <>
              <NumberField
                help="exp.supplyWon"
                name="supplyWon"
                required
                unit="원"
                min={1}
                defaultValue={supply}
                from={fromSrc}
              />
              <NumberField
                help="exp.vatWon"
                name="vatWon"
                unit="원"
                min={0}
                defaultValue={vat}
                suggested={supply ? vatOf(supply) : undefined}
                from={fromSrc}
              />
            </>
          )}
          {src && src.kind !== "settle" && (
            <p className="text-xs text-[var(--muted)] md:col-span-2">
              {`이 전표의 남은 금액 ${won(remain)}(근거 ${won(src.totalWon)}, 이미 결의 ${won(src.usedWon)})을 넘을 수 없습니다.`}
            </p>
          )}
          <div className="md:col-span-2">
            <TextAreaField
              help="exp.purpose"
              name="purpose"
              required={!src}
              rows={2}
              defaultValue={old?.purpose ?? lease?.purpose ?? txPre?.purpose ?? (toolPick ? `치공구 보충: ${toolPick.name} ${toolPick.qty}개(안전재고 부족)` : "")}
              from={old || lease || txPre ? fromSrc : undefined}
            />
          </div>
          <SelectField
            help="exp.evidenceKind"
            name="evidenceKind"
            required
            defaultValue={
              src?.invoiceNo ? "tax_invoice" : (old?.evidenceKind ?? txPre?.evidenceKind ?? "")
            }
            placeholder="증빙 고르기"
            from={src?.invoiceNo ? "발주서에 연결한 세금계산서" : txPre?.evidenceKind ? fromSrc : undefined}
            options={opts(EVIDENCE_KINDS)}
          />
          <TextField
            help="exp.evidenceNo"
            name="evidenceNo"
            defaultValue={src?.invoiceNo ?? old?.evidenceNo ?? txPre?.evidenceNo ?? ""}
            from={src?.invoiceNo ? "발주서" : txPre?.evidenceNo ? fromSrc : undefined}
          />
          <DateField
            help="exp.evidenceOn"
            name="evidenceOn"
            defaultValue={src?.invoiceOn ?? old?.evidenceOn ?? txPre?.evidenceOn ?? ""}
            quick={["today"]}
          />
          <DateField
            help="exp.dueOn"
            name="dueOn"
            defaultValue={old?.dueOn ?? (src?.kind === "settle" ? (src.on && src.on >= seoulDate() ? src.on : seoulDate()) : "")}
            from={src?.kind === "settle" ? "결제 조건" : undefined}
            min={seoulDate()}
            quick={["today", "week", "nextMonth"]}
          />
          <div className="md:col-span-2">
            <EvidenceFiles />
          </div>
          <p className="text-xs text-[var(--muted)] md:col-span-2">
            {won(pol["tax.simple_receipt_max"])}{josa(won(pol["tax.simple_receipt_max"]), "이")} 넘는데 간이영수증만 있으면 적격 증빙이
            아니어서 가산세(2%) 대상입니다. 증빙을 아직 못 받았으면 &apos;아직
            못 받음&apos;으로 올리고, 받으면 붙여야 지급됩니다. 업체 계좌 이체는
            전화로 확인한 계좌로만 보냅니다.
          </p>
          <div className="md:col-span-2">
            <SubmitButton>결재에 올리기</SubmitButton>
          </div>
        </AssistForm>
      </Card>
    </>
  );
}
