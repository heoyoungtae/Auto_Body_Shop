import Link from "@/app/_link";
import type { PageHelpKey } from "@/modules/help/pages";
import { requireUser } from "../_lib/session";
import { Card, PageTitle } from "../_ui";

const ITEMS: { href: string; title: string; body: string; help: PageHelpKey }[] = [
  { help: "settings.shop", href: "/settings/shop", title: "사업장 정보", body: "업체명·대표자·사업자등록번호·정비업 등록번호·주소. 법정 견적서·정비명세서에 찍힙니다." },
  { help: "settings.app", href: "/settings/app-settings", title: "앱 설정(이름·로고·모양)", body: "앱 이름·짧은 이름·강조색·설치한 앱 색·직원 처음 화면 모양, 로고·앱 아이콘 PNG. 직원 각자의 밝기·글자 크기는 내 이름 메뉴 › 앱 설정." },
  { help: "settings.rules", href: "/settings/rules", title: "규칙 한눈에", body: "앱이 따르는 규칙이 어디서 정해지는지 한 목록으로: 설정에서 고침·앱 안에 박힘(설정으로 옮길 묶음)·보기만(법령). 엑셀로도 받습니다." },
  { help: "settings.history", href: "/settings/history", title: "바꾼 이력(되돌리기)", body: "회사 설정을 누가·언제·무엇을 바꿨는지 한 화면에서 보고, 한 건씩 또는 보관 시점으로 되돌립니다(대표)." },
  { help: "settings.estimateBasis", href: "/settings/estimate-basis", title: "견적 기준", body: "견적에 쓰는 기준을 한곳에서: 차 부위와 번호 차례, 같은 번호 안 차례, 계산 비율(부분 도장·내판), 엑셀 받기·올리기, 같이 넣는 작업(도장할 때 함께 떼는 부품), 공임 기준표·업체 단가표, 세부 부위, 테크베이 글 읽기, 견적 숫자, 바꾼 이력." },
  { help: "settings.workBasis", href: "/settings/work-basis", title: "작업·검사 기준", body: "공정을 끝낼 때 확인하는 자주 검사·사진, 최종 검사 항목(F-05-01), 입고 점검 목록(차체 특이 사항·장착 단말기)." },
  { help: "settings.moneyBasis", href: "/settings/money-basis", title: "돈·구매 기준", body: "통장 자동 분류 낱말, 입고 검수 항목, 협력업체 평가 항목 이름·배점, 돈·구매 숫자 기준(등록 기준 점수·유효기간·단가 오름·미수 독촉), 지출 계정·재고 단위 보기." },
  { help: "settings.peopleBasis", href: "/settings/people-basis", title: "인사 기준", body: "작업 배정(공정별 필요 역량·자동 배정 대상과 차례), 신입 온보딩 항목·기한, 인사 평가·퇴직 점검 항목 이름, 역량 단계·교육·근태 숫자 기준." },
  { help: "settings.fixedValues", href: "/settings/fixed-values", title: "법정 값·시스템 한도", body: "법이 정한 값(현금영수증 의무·주 연장근로 한도 등)과 서버 한도(사진·파일 크기·문자 길이)를 근거와 함께 보기만." },
  { help: "settings.laws", href: "/settings/laws", title: "법령 근거", body: "앱 글에 적힌 법령 근거와 그 조문. 법제처에서 매일 개정을 확인해 조문을 새로 받고, 신구조문대비표와 함께 대표에게 알림. 업무 분야별로 조문을 찾아 봅니다." },
  { help: "settings.tablet", href: "/settings/tablet", title: "작업장 태블릿", body: "작업장 태블릿 켜기·태블릿 계정·이름 풀림 시간·PIN 묻기·작업마다 기본 구역·관제와 상품화 앱으로 보내기. 처음엔 모두 끔." },
  { help: "settings.learn", href: "/settings/learn", title: "배운 것(자동 분류)", body: "직원이 고른 기록으로 배운 답: 테크베이 요청 문장 읽기·요청별 견적 줄·항목 구분·작업 자리. 지난 기록으로 맞힌 비율, 끄기·고정·고치기, 기준." },
  { help: "settings.qualityBasis", href: "/settings/quality-basis", title: "품질·안전 기준", body: "3정5S 구역 이름·일일 점검 항목, 고객 만족도 설문 문항, 화학물질 분류별 기본 보호구, 부적합·품질목표·설문·안전 숫자 기준." },
  { help: "settings.reportBasis", href: "/settings/report-basis", title: "보고서 기준", body: "차종·부위 분석의 처리 방법 묶음·그림 부위 수, 관제 분석의 리드타임 구간." },
  { help: "settings.notifyBasis", href: "/settings/notify-basis", title: "알림 기준", body: "알림 분류(화면 주소·글 낱말), 급함·보통·참고 중요도, 마지막 것만 남길 알림, 휴대폰 푸시를 받을 중요도." },
  { help: "settings.labor", href: "/settings/labor", title: "공임 기준표(F-03-01)", body: "시간당 공임, 작업별 표준 시간, 패널당 도장 단가와 도장 등급 계수. 견적이 이 표로 계산됩니다." },
  { help: "settings.insurers", href: "/settings/insurers", title: "보험사·AOS", body: "보험사·공제조합·렌터카 목록, 보험사별 계약 시간당 공임·부품 할인율·보상 담당자, AOS 사용 여부." },
  { help: "settings.bodyParts", href: "/settings/body-parts", title: "차 부위·세부 부위", body: "차 그림의 부위 안에서 쓰는 세부 부품 이름. 기본 목록에 없는 부품을 더하면 진단 화면 목록에 나옵니다." },
  { help: "settings.models", href: "/settings/models", title: "차종", body: "제조사·차종·세대마다 생산 연도·차형·국산/수입·다른 이름. 차는 이 줄을 불러와 씁니다. 짝 못 찾은 차를 여기서 잇습니다." },
  { help: "settings.colors", href: "/settings/colors", title: "차량 색상 코드", body: "제조사·색상 코드마다 색 이름·코트·광·색 종류·색 계열과 쓰는 차종. 차량 칸에서 코드를 고르면 이 값을 불러옵니다." },
  { help: "settings.branches", href: "/settings/branches", title: "본점·지점", body: "본점과 지점 목록, 직원의 소속 지점과 지점별 역할. 지점이 하나뿐이면 다른 화면은 그대로입니다." },
  { help: "settings.workplaces", href: "/settings/workplaces", title: "작업장", body: "같은 부지 안의 판금동·도장 부스·세차장·창고 목록. 공정 배정·설비 위치·5S 구역이 이 목록을 씁니다." },
  { help: "settings.floorPlan", href: "/settings/floor-plan", title: "배치도", body: "관제 '위치 현황'과 같은 공장 배치. 구역 바탕색·관제 위치 이름·작업장·오래 머묾 기준·빈 방 알림. 입고 차량 현황 '배치도' 보기가 씁니다." },
  { help: "settings.simplify", href: "/settings/simplify", title: "간소화", body: "직원이 누르고 적는 일을 줄이는 설정(작업 지시서 자동, '모두 이상 없음', 사진 한 번에 등). 간편 모드 단추로 한 번에 켭니다." },
  { help: "settings.policies", href: "/settings/policies", title: "정책값(부록 D)", body: "기한·주기·기준 점수 같은 숫자 규칙. 대표가 바꾸고, 바꾼 이력이 남습니다." },
  { help: "settings.delegation", href: "/settings/delegation", title: "전결 규정(부록 B)", body: "업무와 금액별 최종 승인자. 대표가 구간을 바꿉니다." },
  { help: "settings.users", href: "/settings/users", title: "로그인 계정·대리 승인", body: "계정의 상태·역할·접속 기기, 임시 비밀번호·잠금·로그아웃, 대표 부재 시 대리 승인자. 새 직원은 직원 명부에서 등록합니다." },
  { help: "settings.permissions", href: "/settings/permissions", title: "권한표", body: "업무마다 어느 역할이 할 수 있는지. 앱의 권한 검사가 이 표를 따릅니다." },
  { help: "settings.messaging", href: "/settings/messaging", title: "문자 발송 서비스", body: "발신번호, 080 수신거부 번호, 연결 시험. 대행사 키는 외부 연결에서." },
  { help: "settings.kakao", href: "/settings/kakao", title: "카카오 알림톡", body: "예약·견적·출고·설문 안내 템플릿과 카카오 승인 코드." },
  { help: "settings.calendar", href: "/settings/calendar", title: "영업일·휴무일", body: "문 여는 요일, 공휴일에 쉬는지, 가게 휴무·특별 영업일. 영업일 기한과 예약 달력이 따릅니다." },
  { help: "settings.punch", href: "/settings/punch", title: "출퇴근 장소(와이파이)", body: "공업사 와이파이의 인터넷 주소. 여기서 접속한 기기만 출근·퇴근을 누를 수 있습니다." },
  { help: "settings.tv", href: "/settings/tv", title: "TV 현황판 연결", body: "공장 TV에 정비 현황판을 띄우는 링크(로그인 없이 읽기 전용)와 띄우는 방법. 테크베이용 현황판 링크는 설정 › 테크베이에서." },
  { help: "settings.techbay", href: "/settings/techbay", title: "테크베이", body: "테크베이 상품화 앱 연결(로그인)·상품화 접수 감시·작업 내용에서 기억한 말·테크베이용 TV 현황판 링크, 업체 단가표 바로가기." },
  { help: "settings.server", href: "/settings/server", title: "서버", body: "서버(미니 PC) 위치·버전·디스크·백업 상태와 '지금 새 버전 올리기'. 서버가 멀리 있어도 여기서 합니다." },
  { help: "settings.gift", href: "/settings/gift", title: "기프티콘 공급사", body: "발신번호·카드·배너·문구와 미리보기, 월 예산·건당 상한·중복 방지 기간. 공급사 키는 외부 연결에서." },
  { help: "settings.connections", href: "/settings/connections", title: "외부 연결(키 한곳)", body: "바깥 서비스 키·계정을 한곳에서: 법제처 OC 값, 공공데이터포털 인증키, 문자·알림톡 대행사, 기프티콘 공급사, 테크베이 관제 계정, 클라우드플레어 토큰." },
];

/** 설정 메뉴와 같은 7묶음·같은 차례(대표 2026-12-24 "설정 메뉴도 너무 많아 정돈과 정렬") */
const GROUPS: [string, string[]][] = [
  ["우리 공업사", ["/settings/shop", "/settings/branches", "/settings/workplaces", "/settings/floor-plan", "/settings/calendar", "/settings/punch"]],
  ["사람·권한", ["/settings/users", "/settings/permissions", "/settings/delegation", "/settings/tablet"]],
  ["수리·견적 기준", ["/settings/estimate-basis", "/settings/labor", "/settings/work-basis", "/settings/models", "/settings/colors", "/settings/body-parts", "/settings/insurers"]],
  ["운영 기준", ["/settings/money-basis", "/settings/people-basis", "/settings/quality-basis", "/settings/notify-basis", "/settings/report-basis", "/settings/simplify"]],
  ["규칙·법령", ["/settings/rules", "/settings/policies", "/settings/fixed-values", "/settings/laws", "/settings/learn", "/settings/history"]],
  ["외부 연결", ["/settings/connections", "/settings/messaging", "/settings/kakao", "/settings/gift", "/settings/techbay"]],
  ["화면·서버", ["/settings/app-settings", "/settings/tv", "/settings/server"]],
];

export default async function SettingsPage() {
  await requireUser();
  return (
    <>
      <PageTitle help="settings" sub="모든 직원이 볼 수 있고, 바꾸는 것은 대표만 할 수 있습니다.">설정</PageTitle>
      <div className="space-y-5">
        {GROUPS.map(([g, hs]) => (
          <section key={g}>
            <h2 className="mb-2 text-sm font-semibold text-[var(--muted)]">{g}</h2>
            <div className="grid gap-4 md:grid-cols-3">
              {hs
                .map((h) => ITEMS.find((i) => i.href === h))
                .filter((i): i is (typeof ITEMS)[number] => !!i)
                .map((i) => (
                  <Card key={i.href} help={{ kind: "page", id: i.help }} title={<Link href={i.href} className="text-[var(--accent)] hover:underline">{i.title}</Link>}>
                    {/* 휴대폰은 설명 한 줄만(전체는 ?), 대표 2026-12-12 "촘촘히" */}
                    <p className="text-sm text-[var(--muted)] max-sm:truncate">{i.body}</p>
                  </Card>
                ))}
            </div>
          </section>
        ))}
      </div>
    </>
  );
}
