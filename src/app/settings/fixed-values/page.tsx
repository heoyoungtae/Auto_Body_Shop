// 설정 › 법정 값·시스템 한도(대표 2026-12-04 "앱 안에 들어 있는 기준을 모두 설정으로", 7묶음).
// 법이 정한 값과 서버를 지키는 한도는 공업사가 바꾸지 않으므로 보기만 한다. 다만 앱 안에 숨어 있지 않게 한 화면에 모아 근거와 함께 보인다.
// 값은 앱이 실제로 쓰는 상수를 그대로 불러와 보이므로, 앱이 바뀌면 이 화면도 같이 바뀐다.
import Link from "@/app/_link";
import { LMS_MAX, SMS_MAX } from "@/modules/messaging/rules";
import { CASH_RECEIPT_MUST, SIMPLE_RECEIPT_MAX } from "@/modules/money/rules";
import { DILIGENT_REPORT_REVENUE } from "@/modules/money/tax-rules";
import { RULES_DUTY_HEADCOUNT } from "@/modules/platform/features";
import { MAX_DOC_BYTES, MAX_IMAGE_BYTES } from "@/modules/platform/storage";
import { MAX_BRAND_BYTES } from "@/modules/platform/brand-assets";
import { PAGE_SIZE } from "@/modules/listq/core";
import { VAT } from "@/modules/purchase/rules";
import { MAX_QUOTE_BYTES } from "@/modules/purchase/quote-import";
import { SETTLE_DAYS } from "@/modules/staff/exit";
import { CONVERTED_DEDUCTION, LOCAL_RATE, SERVICE_DEDUCTION } from "@/modules/staff/retire-tax";
import { BASIC_RATES } from "@/modules/staff/income-tax";
import { KEEP_YEARS_AFTER_EXIT } from "@/modules/staff/files";
import { WEEKLY_OVERTIME_MAX } from "@/modules/staff/leave-rules";
import { MAX_VIDEO_BYTES } from "@/modules/staff/training-rules";
import { INVOICE_LEGAL_DAY } from "@/modules/money/ledger-rules";
import { requireUser } from "../../_lib/session";
import { StdText } from "../../_std-text";
import { Card, PageTitle } from "../../_ui";

const won = (n: number) => `${n.toLocaleString("ko-KR")}원`;
const mb = (b: number) => `${Math.round((b / 1024 / 1024) * 10) / 10}MB`;

type Row = { name: string; value: string; basis: string; law?: string; use: string };

const LEGAL: Row[] = [
  { name: "현금영수증 의무 발행", value: `${won(CASH_RECEIPT_MUST)} 이상`, basis: "소득세법 제162조의3 ④", law: "소득세법", use: "입금 받을 때 의무 발행 확인" },
  { name: "간이영수증 증빙 한도", value: `${won(SIMPLE_RECEIPT_MAX)} 이하`, basis: "법인세법 제76조·소득세법 제81조의6", law: "소득세법", use: "지출 결의 증빙 확인(넘으면 가산세 경고)" },
  { name: "부가가치세율", value: `${VAT * 100}%`, basis: "부가가치세법 제30조", law: "부가가치세법", use: "견적·발주·거래명세서 세액" },
  { name: "월 합계 세금계산서 발급 기한", value: `공급한 달 다음 달 ${INVOICE_LEGAL_DAY}일`, basis: "부가가치세법 제34조 ③", law: "부가가치세법", use: "업체 청구서 세금계산서 할 일·설정 '늦어도 ○일' 한도" },
  { name: "성실신고확인 대상 수입금액", value: won(DILIGENT_REPORT_REVENUE), basis: "소득세법 시행령 제133조", law: "소득세법시행령", use: "사업 형태별 절세 안내" },
  { name: "주 연장근로 한도", value: `${WEEKLY_OVERTIME_MAX}시간`, basis: "근로기준법 제53조", law: "근로기준법", use: "설정 › 인사 기준 › 숫자 기준 '연장근무 주 12시간 넘으면 막기'를 켜면 연장 신청·지시를 막음(처음 끔)" },
  { name: "퇴직 임금·퇴직금 지급 기한", value: `${SETTLE_DAYS}일 안`, basis: "근로기준법 제36조·퇴직급여법 제9조", law: "근로기준법", use: "퇴직 점검 정산 기한" },
  { name: "취업규칙 작성·신고 의무", value: `상시 ${RULES_DUTY_HEADCOUNT}명 이상`, basis: "근로기준법 제93조", law: "근로기준법", use: "취업규칙 메뉴 켜기 안내" },
  { name: "퇴직자 서류 보존", value: `퇴직 뒤 ${KEEP_YEARS_AFTER_EXIT}년`, basis: "근로기준법 제42조", law: "근로기준법", use: "직원 서류함 지우기 때" },
];

const man = (n: number) => {
  const eok = Math.floor(n / 1e8);
  const rest = (n % 1e8) / 1e4;
  return eok ? `${eok}억${rest ? ` ${rest.toLocaleString("ko-KR")}만` : ""}` : `${rest.toLocaleString("ko-KR")}만`;
};
const tiers = <T extends [number, number, number]>(t: T[], f: (cap: number, base: number, x: number, prev: number) => string) =>
  t.map(([cap, base, x], i) => f(cap, base, x, i ? t[i - 1][0] : 0)).join(" · ");

/** 퇴직소득세 공제표·세율(인사 › 퇴직 점검표·원천징수영수증·급여 원천세 자료가 이 값으로 계산) */
const RETIRE: Row[] = [
  {
    name: "근속연수공제",
    value: "근속연수 구간별",
    basis: `소득세법 제48조 ① 1호 · ${tiers(SERVICE_DEDUCTION, (cap, base, per, prev) => `${cap === Infinity ? `${prev}년 초과` : `${cap}년 이하`} ${base ? `${man(base)}원 + ` : ""}${man(per)}원×(근속연수${prev ? `−${prev}` : ""})`)}`,
    law: "소득세법",
    use: "퇴직금이 공제보다 적으면 퇴직금만큼(제48조 ②)",
  },
  {
    name: "환산급여공제",
    value: "환산급여 구간별",
    basis: `소득세법 제48조 ① 2호 · ${tiers(CONVERTED_DEDUCTION, (cap, base, r, prev) => `${cap === Infinity ? `${man(prev)}원 초과` : `${man(cap)}원 이하`} ${base ? `${man(base)}원 + 넘는 금액의 ` : ""}${Math.round(r * 100)}%`)}`,
    law: "소득세법",
    use: "환산급여 = (퇴직금 − 근속연수공제) × 12 ÷ 근속연수",
  },
  {
    name: "퇴직소득 세율",
    value: `기본세율 ${BASIC_RATES[0][1] * 100}~${BASIC_RATES[BASIC_RATES.length - 1][1] * 100}%`,
    basis: `소득세법 제55조 ①·② · ${tiers(BASIC_RATES.map(([c, r]) => [c, 0, r] as [number, number, number]), (cap, _b, r, prev) => `${cap === Infinity ? `${man(prev)}원 초과` : `${man(cap)}원 이하`} ${Math.round(r * 100)}%`)}`,
    law: "소득세법",
    use: "과세표준 × 세율 ÷ 12 × 근속연수",
  },
  { name: "퇴직소득 지방소득세", value: `소득세의 ${LOCAL_RATE * 100}%`, basis: "지방세법 제103조의13", law: "지방세법", use: "원천징수영수증·실지급액" },
];

const LIMITS: Row[] = [
  { name: "사진 한 장", value: mb(MAX_IMAGE_BYTES), basis: "서버 저장 공간·속도", use: "모든 사진 올리기" },
  { name: "서류(그림·PDF) 한 개", value: mb(MAX_DOC_BYTES), basis: "서버 저장 공간", use: "사업자등록증·통장 사본·증빙" },
  { name: "업체 견적서 파일", value: mb(MAX_QUOTE_BYTES), basis: "서버 처리 시간", use: "견적서 올리기(엑셀·PDF)" },
  { name: "교육 영상", value: mb(MAX_VIDEO_BYTES), basis: "서버 저장 공간", use: "개별 교육 영상" },
  { name: "로고·아이콘", value: mb(MAX_BRAND_BYTES), basis: "화면 속도", use: "설정 › 로고·앱 아이콘" },
  { name: "목록 한 번에", value: `${PAGE_SIZE}줄(더보기로 이어 봄)`, basis: "화면 속도", use: "긴 목록" },
  { name: "문자 한 통", value: `단문 ${SMS_MAX}바이트 · 장문 ${LMS_MAX}바이트`, basis: "문자 대행사 규격", use: "문자·알림톡 대체 문자" },
  { name: "기준 바꾼 이력", value: "기준마다 최근 50번", basis: "설정 저장 크기", use: "견적·작업·돈·인사·품질 기준 바꾼 이력" },
];

function Table({ rows }: { rows: Row[] }) {
  return (
    <ul className="divide-y divide-[var(--line)] text-sm">
      {rows.map((r) => (
        <li key={r.name} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 py-1.5">
          <span className="min-w-0">
            {r.name}
            <span className="block text-xs text-[var(--muted)]">
              {r.law ? <StdText text={r.basis} /> : r.basis}{" "}
              · {r.use}
            </span>
          </span>
          <b className="text-right tabular-nums">{r.value}</b>
        </li>
      ))}
    </ul>
  );
}

export default async function FixedValuesPage() {
  await requireUser();
  return (
    <>
      <PageTitle help="settings.fixedValues" sub="법이 정한 값과 서버를 지키는 한도입니다. 공업사가 바꾸지 않으므로 보기만 합니다. 근거를 누르면 설정 › 법령 근거의 조문이 열립니다.">
        법정 값·시스템 한도
      </PageTitle>
      <div className="grid items-start gap-4 xl:grid-cols-2">
        <Card title="법정 값" help={{ kind: "panel", id: "set.fixedLegal" }}>
          <Table rows={LEGAL} />
          <p className="mt-2 text-xs text-[var(--muted)]">
            최저임금·4대 보험 요율·연차처럼 해마다 바뀌는 법정 값은 <Link href="/settings/policies" className="underline">정책값</Link>에 &lsquo;법정&rsquo; 표시로 있습니다. 기록 보존 연수는 <Link href="/records/purge" className="underline">기록 보존·파기</Link>에서 봅니다.
          </p>
        </Card>
        <Card title="퇴직소득세 공제표·세율" help={{ kind: "panel", id: "set.fixedRetire" }}>
          <Table rows={RETIRE} />
        </Card>
        <Card title="시스템 한도" help={{ kind: "panel", id: "set.fixedLimits" }}>
          <Table rows={LIMITS} />
          <p className="mt-2 text-xs text-[var(--muted)]">로그인 유지 시간은 <Link href="/settings/app-settings" className="underline">설정 › 앱 설정</Link>에서 고릅니다.</p>
        </Card>
      </div>
    </>
  );
}
