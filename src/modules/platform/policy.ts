// 정책값 — 사내 표준서 부록 D. 숫자 규칙은 코드에 박지 않고 이 키로만 읽는다(앱 설계서 8.4).
// 기본값은 표준서의 제안값이다. 대표가 설정 화면에서 바꾸면 policy_setting 에 이력이 쌓이고, 최신 시행분이 이긴다.
import { UserError } from "@/modules/platform/errors";
import { desc, eq, gt, lte } from "drizzle-orm";
import type { Db } from "@/db/client";
import { appUser, policySetting } from "@/db/schema";
import { writeAudit } from "./audit";
import { seoulDate } from "./time";

type Def = {
  value: number;
  unit: string;
  label: string;
  clause: string;
  min?: number;
  max?: number;
};

export const DEFAULT_POLICY = {
  "consult.reply_business_days": {
    value: 1,
    unit: "영업일",
    label: "상담 회신 기한",
    clause: "1.1",
  },
  "consult.follow_up_days": {
    value: 3,
    unit: "일 뒤",
    label: "미예약 상담 재연락",
    clause: "1.1",
  },
  "intake.daily_capacity": {
    value: 0,
    unit: "대(0=미정)",
    label: "일별 입고 한도",
    clause: "1.2",
  },
  "intake.min_photos": {
    // 입고 사진은 선택(대표 2026-12-01). 1~8로 올리면 그 장수와 계기판 사진이 다시 필수가 된다
    value: 0,
    unit: "장(0=선택)",
    label: "입고 사진 최소(8방향)",
    min: 0,
    max: 8,
    clause: "2.1",
  },
  // 테크베이 주문 외장 색 → 차량 색상 코드(대표 결정 2026-12-04). 빈 칸만 채우고, 이미 적힌 코드와 다르면 알리기만 한다
  "intake.techbay_color": {
    value: 1,
    unit: "(1=켬, 0=끔)",
    label: "테크베이 외장 색을 차량 색상 코드에 넣기",
    clause: "1.1",
    min: 0,
    max: 1,
  },
  // 상품화 앱 차량 정보 → 차량 정보 빈 칸(대표 2026-12-15): 최초 등록일·연료·색 이름·색 값·차대번호·연식, 주행거리는 새 값이 크면
  "intake.techbay_carinfo": {
    value: 1,
    unit: "(1=켬, 0=끔)",
    label: "상품화 앱 차량 정보를 차량 정보 빈 칸에 넣기",
    clause: "1.1",
    min: 0,
    max: 1,
  },
  // 시험 입력 지우기 단추(PR #165): 시험 수리 건을 다 지운 뒤 대표 지시로 감춤(2026-12-05 "시험입력 지우기 버튼 감춰라"). 다시 쓸 때 1
  "repair.erase_test_button": { value: 0, unit: "(1=보임, 0=감춤)", label: "수리 건·상담 '시험 입력 지우기' 단추 보이기", clause: "STD-Q 8절", min: 0, max: 1 },
  // 차 그림을 차 색으로(대표 2026-12-16 '원래 색 그대로'): 차량 정보의 색 값(상품화 앱 색 동그라미)으로 차체를 칠하고 유리·라이트는 빼고, 선화는 차 색 계열
  "repair.map_car_color": { value: 1, unit: "(1=켬, 0=끔)", label: "차 그림을 차 색으로 칠하기", clause: "3.1", min: 0, max: 1 },
  // 인쇄(작업자용 종이·손상 부위도)에도 차 색(대표 2026-12-16 "설정에 '인쇄에도 차량 색 적용'", "처음 값은 켜고")
  "repair.map_car_color_print": { value: 1, unit: "(1=켬, 0=끔)", label: "인쇄에도 차량 색 적용", clause: "3.1", min: 0, max: 1 },
  "intake.sign_skip": {
    value: 1,
    unit: "(1=생략, 0=서명 받음)",
    label: "입고 고객 서명 생략",
    clause: "2.1",
    min: 0,
    max: 1,
  },
  // 간소화(설정 › 간소화, 대표 2026-11-24 '진행하라'): 1=켬(간편), 0=끔(표준대로 전부 기록). 처음 값은 간편 모드
  "simple.work_order_auto": { value: 1, unit: "(1=켬, 0=끔)", label: "간소화: 고객 승인 때 작업 지시서 자동", clause: "4.1", min: 0, max: 1 },
  "simple.step_groups": { value: 1, unit: "(1=켬, 0=끔)", label: "간소화: 공정 3묶음·시작 단추 없음", clause: "4.1", min: 0, max: 1 },
  // 파츠×작업 공정(대표 2026-12-05): 켜면 새 작업 지시서를 관제와 같은 파츠×작업으로 만든다. 3묶음(simple.step_groups)은 지우지 않고 끄기만(백업 방식)
  "simple.parts_task": { value: 1, unit: "(1=켬, 0=끔)", label: "간소화: 파츠×작업 공정(관제와 같은 방식)", clause: "4.1", min: 0, max: 1 },
  // 최종 검사 건너뛰기(대표 2026-12-05): 처음 끔. 보험 건 포함은 따로(처음 끔)
  "simple.photo_per_group": { value: 1, unit: "(1=켬, 0=끔)", label: "간소화: 공정 사진 묶음 단위로 받기", clause: "4.1", min: 0, max: 1 },
  // 공정 사진 묶음 최소(대표 2026-12-01 '사진 묶음 0장 이상으로 선택'): 처음 값 0=사진 없이도 묶음 끝. 보험 건은 따로(공정마다 1장)
  "work.group_min_photos": { value: 0, unit: "장(0=선택)", label: "공정 사진 묶음 최소(자비 수리)", clause: "4.1", min: 0, max: 5 },
  "simple.check_all": { value: 1, unit: "(1=켬, 0=끔)", label: "간소화: '모두 이상 없음' 한 번에 체크", clause: "4.1", min: 0, max: 1 },
  "simple.photo_bulk": { value: 1, unit: "(1=켬, 0=끔)", label: "간소화: 입고 사진 한 번에 올리기", clause: "2.1", min: 0, max: 1 },
  "simple.statement_deliver": { value: 1, unit: "(1=켬, 0=끔)", label: "간소화: 정비명세서 발급·인도 한 화면", clause: "8절", min: 0, max: 1 },
  "simple.intake_agree_one": { value: 1, unit: "(1=켬, 0=끔)", label: "간소화: 입고 확인·이동 동의 한 체크", clause: "2.1", min: 0, max: 1 },
  "simple.estimate_send": { value: 1, unit: "(1=켬, 0=끔)", label: "간소화: 견적 발급 때 고객 링크 바로 보내기", clause: "3.2", min: 0, max: 1 },
  "simple.diag_auto": { value: 1, unit: "(1=켬, 0=끔)", label: "간소화: 진단 확인하면 견적까지 바로", clause: "2.2", min: 0, max: 1 },
  "simple.journal_quiet": { value: 1, unit: "(1=켬, 0=끔)", label: "간소화: 특이사항 없는 업무일지 확인 생략", clause: "11", min: 0, max: 1 },
  "simple.notice_digest": { value: 1, unit: "(1=켬, 0=끔)", label: "간소화: 급하지 않은 알림 하루 2번 묶기", clause: "-", min: 0, max: 1 },
  "simple.qc_quick": { value: 1, unit: "(1=켬, 0=끔)", label: "간소화: 최종 검사 '전부 합격'·도막 측정 생략", clause: "5절", min: 0, max: 1 },
  "simple.deliver_sign_skip": { value: 1, unit: "(1=켬, 0=끔)", label: "간소화: 출고 인수 서명 생략", clause: "8.4", min: 0, max: 1 },
  "simple.deliver_payment": { value: 1, unit: "(1=켬, 0=끔)", label: "간소화: 출고 때 입금 전표 자동", clause: "12.1", min: 0, max: 1 },
  "simple.self_approve": { value: 1, unit: "(1=켬, 0=끔)", label: "간소화: 결재권자 본인 건 바로 승인", clause: "0장 5절", min: 0, max: 1 },
  "simple.push_first": { value: 1, unit: "(1=켬, 0=끔)", label: "간소화: 손님 안내는 앱 푸시 먼저", clause: "-", min: 0, max: 1 },
  "simple.reminder_skip": { value: 1, unit: "(1=켬, 0=끔)", label: "간소화: 예약 확인 직후 전날 안내 생략", clause: "1.2", min: 0, max: 1 },
  "simple.booth_log_auto": { value: 1, unit: "(1=켬, 0=끔)", label: "간소화: 부스 운전 일지 자동 채움", clause: "5절", min: 0, max: 1 },
  "simple.punch_close": { value: 1, unit: "(1=켬, 0=끔)", label: "간소화: 퇴근 때 업무일지 마감", clause: "7.1", min: 0, max: 1 },
  "simple.five_s_weekly": { value: 1, unit: "(1=켬, 0=끔)", label: "간소화: 3정5S 점검 주 1회", clause: "14.1", min: 0, max: 1 },
  "simple.day_close_auto": { value: 1, unit: "(1=켬, 0=끔)", label: "간소화: 일일 마감 자동(현금 없는 날)", clause: "12.4", min: 0, max: 1 },
  "simple.nc_quick": { value: 1, unit: "(1=켬, 0=끔)", label: "간소화: 가벼운 부적합 '수정으로 끝' 한 번에 종결", clause: "10.2", min: 0, max: 1 },
  "simple.qc_photo_reuse": { value: 1, unit: "(1=켬, 0=끔)", label: "간소화: 최종 검사 사진에 마무리 공정 사진 인정(자비 건)", clause: "5.5", min: 0, max: 1 },
  "simple.recurring_expense": { value: 1, unit: "(1=켬, 0=끔)", label: "간소화: 매달 나가는 돈 정기 결의", clause: "12.2", min: 0, max: 1 },
  "simple.po_from_estimate": { value: 1, unit: "(1=켬, 0=끔)", label: "간소화: 고객 승인 견적 부품 발주는 승인 생략", clause: "5.4", min: 0, max: 1 },
  "simple.survey_sample": { value: 1, unit: "(1=켬, 0=끔)", label: "간소화: 만족도 설문은 같은 손님 6개월에 한 번", clause: "6.3", min: 0, max: 1 },
  "simple.std_rev_quiet": { value: 1, unit: "(1=켬, 0=끔)", label: "간소화: 개업 전 표준서 개정 교육 할 일 숨김", clause: "5절", min: 0, max: 1 },
  // 테크베이 견적 빠르게(대표 2026-12-03 1묶음 선택): 처음에는 꺼 둔다(대표 지시 "예기치 못한 변화가 업무에 지장"). 대표가 켜야 바뀐다
  "simple.techbay_auto_out": { value: 1, unit: "(1=켬, 0=끔)", label: "간소화: 상품화 완료된 테크베이 차 합격·출고 자동", clause: "STD-05 8절", min: 0, max: 1 },
  "simple.techbay_fast": { value: 0, unit: "(1=켬, 0=끔)", label: "간소화: 테크베이 주문 한 번에 견적(입고 점검·진단 확인·검토 생략·발급)", clause: "STD-02 5절·STD-03 3절", min: 0, max: 1 },
  "simple.partner_approve": { value: 0, unit: "(1=켬, 0=끔)", label: "간소화: 업체 고객 담당자 승인 기록(서명 없이, 여러 대 한 번에)", clause: "STD-03 5절", min: 0, max: 1 },
  "simple.estimate_small": { value: 1, unit: "(1=켬, 0=끔)", label: "간소화: 소액 견적 내부 검토 생략", clause: "3절", min: 0, max: 1 },
  "estimate.small_won": { value: 500000, unit: "원 이하", label: "소액 견적(내부 검토 생략) 기준", clause: "부록 B", min: 0, max: 5000000 },
  // 대표 2026-12-08: 재고가 모자라 자동 발주가 들어갈 부품 줄은 견적에서 주문 업체를 반드시 고른다(1). 0이면 안 골라도 넣고 발주 때 공장장이 고름
  "estimate.order_supplier_required": { value: 1, unit: "(1=켬, 0=끔)", label: "재고 모자란 견적 부품 줄은 주문 업체 필수", clause: "4절", min: 0, max: 1 },
  "estimate.part_margin_pct": { value: 0, unit: "%", label: "견적 부품 이윤율(매입가에 더함)", clause: "4절", min: 0, max: 100 },
  "estimate.valid_days": {
    value: 30,
    unit: "일",
    label: "견적 유효기간",
    clause: "3.2",
  },
  "estimate.followup_days": {
    value: 1,
    unit: "일 뒤",
    label: "견적 승인 재연락",
    clause: "3.2",
  },
  "estimate.unchanged_keep_own_min": {
    value: 2,
    unit: "분",
    label: "바꾼 것 없는 변경 견적 지우기 전 기다림(만든 사람)",
    clause: "5.3",
    min: 0,
    max: 60,
  },
  "estimate.unchanged_keep_min": {
    value: 10,
    unit: "분",
    label: "바꾼 것 없는 변경 견적 지우기 전 기다림(다른 사람)",
    clause: "5.3",
    min: 0,
    max: 120,
  },
  "estimate.overrun_pct": {
    value: 0,
    unit: "%",
    label: "견적 초과 허용",
    clause: "5.3",
    max: 100,
  },
  "inspect.gap_mm": {
    value: 1,
    unit: "mm 이내",
    label: "최종 검사: 패널 간극 좌우 차",
    clause: "5.5",
  },
  "inspect.film_min_um": {
    value: 100,
    unit: "μm 이상",
    label: "최종 검사: 도막 두께 하한",
    clause: "5.5",
  },
  "inspect.film_max_um": {
    value: 300,
    unit: "μm 이하",
    label: "최종 검사: 도막 두께 상한",
    clause: "5.5",
  },
  "inspect.after_photos": {
    // 작업 후 사진은 선택(대표 2026-12-02). 1 이상으로 올리면 그 장수가 다시 필수가 된다
    value: 0,
    unit: "장(0=선택)",
    label: "최종 검사: 작업 후 사진",
    clause: "5.5",
    min: 0,
    max: 12,
  },
  // 검사 독립성(대표 2026-12-12 "그 차를 작업한 사람은 못 함을 해제"): 1이면 작업한 사람도 최종 검사(검사표에 '작업 참여' 표시만 남김), 0이면 못 함(공장장·대표만 사유 적고)
  "inspect.self_ok": { value: 1, unit: "(1=허용, 0=못 함)", label: "최종 검사: 그 차를 작업한 사람도 검사", clause: "5.3", min: 0, max: 1 },
  "delivery.no_wash_days": {
    value: 7,
    unit: "일",
    label: "출고 후 세차·왁스 금지 안내",
    clause: "5.8",
  },
  "warranty.paint_months": {
    value: 12,
    unit: "개월",
    label: "보증 기간: 도장·판금",
    clause: "6.1",
  },
  "warranty.decision_business_days": {
    value: 3,
    unit: "영업일",
    label: "보증 판정 기한",
    clause: "6.2",
  },
  "survey.delay_days": {
    value: 7,
    unit: "일 뒤",
    label: "만족도 설문 발송",
    clause: "6.3",
  },
  "survey.complaint_threshold": {
    value: 3,
    unit: "점 이하",
    label: "설문 불만 자동 접수",
    clause: "6.3",
    max: 5,
  },
  "complaint.ack_business_days": {
    value: 1,
    unit: "영업일",
    label: "불만 접수 통지",
    clause: "6.4",
  },
  "complaint.reply_days": {
    value: 7,
    unit: "일",
    label: "불만 회신",
    clause: "6.4",
  },
  "nc.decision_hours": {
    value: 24,
    unit: "시간",
    label: "부적합 처리 결정",
    clause: "Q.9",
  },
  "nc.correction_days": {
    value: 14,
    unit: "일",
    label: "시정 완료",
    clause: "Q.9",
  },
  "nc.effect_check_days": {
    value: 30,
    unit: "일",
    label: "효과 확인",
    clause: "Q.9",
  },
  "risk.owner_alert_score": {
    value: 6,
    unit: "점 이상",
    label: "리스크 대표 알림",
    clause: "Q.4",
  },
  "legal.alert_days_first": {
    value: 30,
    unit: "일 전",
    label: "인허가 갱신 알림(1차)",
    clause: "Q.6",
  },
  "legal.alert_days_second": {
    value: 7,
    unit: "일 전",
    label: "인허가 갱신 알림(2차)",
    clause: "Q.6",
  },
  "legal.review_months": {
    value: 3,
    unit: "개월마다",
    label: "법령 개정 확인",
    clause: "Q.6",
  },
  "waste.designated_days": {
    value: 45,
    unit: "일",
    label: "지정폐기물 보관 기간 한도",
    clause: "10.2",
    min: 1,
    max: 365,
  },
  "waste.alert_days": {
    value: 7,
    unit: "일 전",
    label: "폐기물 보관 한도 알림",
    clause: "10.2",
    min: 1,
    max: 60,
  },
  "env.filter_change_days": {
    value: 30,
    unit: "일",
    label: "도장 부스 필터 교체 주기(차압 초과 시 즉시)",
    clause: "10.1",
    min: 1,
    max: 365,
  },
  "supplier.improve_below": {
    value: 70,
    unit: "점 미만",
    label: "협력업체 개선 요청",
    clause: "7.1",
    max: 100,
  },
  "supplier.stop_below": {
    value: 60,
    unit: "점 미만",
    label: "협력업체 거래 중단",
    clause: "7.1",
    max: 100,
  },
  // 앱 안에 박혀 있던 숫자를 정책값으로 옮김(대표 2026-12-04 모든 규칙은 설정에서)
  "supplier.register_min": {
    value: 70,
    unit: "점 이상",
    label: "협력업체 등록 기준(평가 합계)",
    clause: "4.2",
    min: 1,
    max: 100,
  },
  "supplier.emergency_days": {
    value: 7,
    unit: "일 안",
    label: "긴급 사용한 업체 등록 평가 기한",
    clause: "4.2",
    min: 1,
    max: 60,
  },
  "insurance.dunning_days": {
    value: 30,
    unit: "일 뒤",
    label: "보험 미수 독촉",
    clause: "12.3",
  },
  "calibration.interval_months": {
    value: 12,
    unit: "개월",
    label: "측정 장비 교정 주기",
    clause: "8.3",
  },
  "lube.alert_days_before": {
    value: 3,
    unit: "일 전",
    label: "윤활 기한 알림",
    clause: "8.4",
  },
  "pm.alert_days_before": {
    value: 7,
    unit: "일 전",
    label: "예방정비 알림",
    clause: "8.6",
  },
  "five_s.nc_threshold": {
    value: 80,
    unit: "점 미만",
    label: "3정5S 부적합 기준",
    clause: "8.11",
    max: 100,
  },
  "five_s.cleanup_minutes": {
    value: 15,
    unit: "분",
    label: "작업 종료 전 청소 시간",
    clause: "8.10",
  },
  "five_s.red_tag_days": {
    value: 30,
    unit: "일",
    label: "불요품(빨간 딱지) 보류",
    clause: "8.10",
  },
  "proposal.reply_days": {
    value: 14,
    unit: "일",
    label: "개선 제안 회신",
    clause: "8.12",
  },
  // 대표 2026-12-10: 발주서 요청 납기 처음 값 — 이 시각 전이면 오늘, 뒤면 다음 날
  "stock.po_due_cutoff_hour": {
    value: 17,
    unit: "시(전=당일, 뒤=다음 날)",
    label: "발주 요청 납기 처음 값 기준 시각",
    clause: "5.4",
    min: 0,
    max: 24,
  },
  "stock.count_diff_pct": {
    value: 2,
    unit: "% 초과",
    label: "재고 실사 차이(부적합 등록)",
    clause: "7.3",
    max: 100,
  },
  "stock.expiry_alert_days": {
    value: 30,
    unit: "일 전",
    label: "도료 유효기간 임박 알림",
    clause: "6.2",
    min: 1,
    max: 180,
  },
  // 대표 2026-12-16: 견적으로 이어져 빠지는 부품이 아닌 도료·소모품은 새 입고 때 앞서 남은 양을 다 쓴 것으로 본다
  "stock.restock_paint": { value: 1, unit: "(1=켬, 0=끔)", label: "도료: 새 입고 때 앞서 남은 양을 다 쓴 것으로 봄", clause: "7.1", min: 0, max: 1 },
  "stock.restock_consumable": { value: 1, unit: "(1=켬, 0=끔)", label: "소모품: 새 입고 때 앞서 남은 양을 다 쓴 것으로 봄", clause: "7.1", min: 0, max: 1 },
  "stock.track_low": {
    value: 10_000,
    unit: "원",
    label: "재고 관리 방식 추천: 이 단가 미만 소모품은 '관리 안 함'",
    clause: "7.1",
    max: 1_000_000,
  },
  "stock.track_high": {
    value: 50_000,
    unit: "원",
    label: "재고 관리 방식 추천: 이 단가 이상은 '수량 관리'",
    clause: "7.1",
    max: 10_000_000,
  },
  "asset.register_min": {
    value: 500_000,
    unit: "원 이상",
    label: "자산 비품 기준 금액",
    clause: "7.5",
  },
  "asset.immediate_max": {
    value: 1_000_000,
    unit: "원 이하",
    label: "산 날 비용 처리 가능 금액",
    clause: "법인세법 시행령 제31조",
  },
  "asset.fixture_years": {
    value: 5,
    unit: "년",
    label: "비품·공구 내용연수",
    clause: "법인세법 시행규칙 별표5",
    min: 4,
    max: 6,
  },
  "asset.equipment_years": {
    value: 5,
    unit: "년",
    label: "설비(기계장치) 내용연수",
    clause: "법인세법 시행규칙 별표6",
    min: 2,
    max: 20,
  },
  "asset.dep_declining": {
    value: 0,
    unit: "(0 정액·1 정률)",
    label: "기본 상각 방법",
    clause: "법인세법 시행령 제26조",
    min: 0,
    max: 1,
  },
  "asset.contract_alert_days": {
    value: 60,
    unit: "일 전",
    label: "사용계약 만료 알림",
    clause: "대표 지시 2026-11-12",
    min: 7,
    max: 180,
  },
  "payroll.attendance_close_day": {
    value: 3,
    unit: "일(매월)",
    label: "근태 확정일",
    clause: "11.4",
    min: 1,
    max: 28,
  },
  // 앱 안에 박혀 있던 돈·구매 숫자(대표 2026-12-04 모든 규칙은 설정에서)
  "money.ar_dun_days": {
    value: 30,
    unit: "일 뒤",
    label: "고객 미수 독촉(출고 뒤)",
    clause: "12.3",
    min: 1,
    max: 365,
  },
  "money.recur_diff_pct": {
    value: 20,
    unit: "% 넘게",
    label: "정기 결의: 지난번과 금액이 다르면 다시 결재",
    clause: "12.1",
    min: 1,
    max: 100,
  },
  "stock.price_rise_pct": {
    value: 10,
    unit: "% 이상",
    label: "매입·견적 단가 오름 대표 알림",
    clause: "7.1",
    min: 1,
    max: 100,
  },
  "money.outsource_trade": {
    value: 1,
    unit: "(1=외상매입금, 0=미지급금)",
    label: "외주 가공 대금 계정",
    clause: "12.2",
    min: 0,
    max: 1,
  },
  "money.card_pay_day": {
    value: 14,
    unit: "일(매월, 전달 사용분)",
    label: "사업자 카드 결제일",
    clause: "12.2",
    min: 1,
    max: 28,
  },
  "money.pay_alert_days": {
    value: 3,
    unit: "일 전",
    label: "외상 지급 기한 알림",
    clause: "12.2",
    min: 0,
    max: 30,
  },
  "money.event_client_max": {
    value: 200_000,
    unit: "원(1회)",
    label: "거래처 경조사비 1회 한도",
    clause: "12.2",
    min: 0,
    max: 1_000_000,
  },
  "money.entertain_base": {
    value: 36_000_000,
    unit: "원(연, 중소기업)",
    label: "접대비 기본 한도",
    clause: "12.2",
    min: 0,
    max: 100_000_000,
  },
  "money.entertain_alert_pct": {
    value: 80,
    unit: "%",
    label: "접대비 한도 알림",
    clause: "12.2",
    min: 10,
    max: 100,
  },
  "tax.simple_receipt_max": {
    value: 30_000,
    unit: "원(1건)",
    label: "간이영수증 인정 한도(적격증빙 기준)",
    clause: "12.2",
    min: 0,
    max: 1_000_000,
  },
  "tax.cash_receipt_must": {
    value: 100_000,
    unit: "원 이상(1건)",
    label: "현금영수증 의무 발행 기준",
    clause: "12.1",
    min: 0,
    max: 1_000_000,
  },
  "tax.car_expense_cap": {
    value: 15_000_000,
    unit: "원(연, 1대)",
    label: "업무용 승용차 비용 한도(운행기록부 없을 때)",
    clause: "12.2",
    min: 0,
    max: 100_000_000,
  },
  "tax.car_dep_cap": {
    value: 8_000_000,
    unit: "원(연, 1대)",
    label: "업무용 승용차 감가상각비 한도",
    clause: "12.2",
    min: 0,
    max: 100_000_000,
  },
  "welfare.event_wedding": {
    value: 300_000,
    unit: "원",
    label: "직원 경조금: 본인 결혼",
    clause: "11.5",
    min: 0,
    max: 5_000_000,
  },
  "welfare.event_wedding_child": {
    value: 200_000,
    unit: "원",
    label: "직원 경조금: 자녀 결혼",
    clause: "11.5",
    min: 0,
    max: 5_000_000,
  },
  "welfare.event_birth": {
    value: 100_000,
    unit: "원",
    label: "직원 경조금: 출산·돌",
    clause: "11.5",
    min: 0,
    max: 5_000_000,
  },
  "welfare.event_funeral": {
    value: 300_000,
    unit: "원",
    label: "직원 경조금: 부모·배우자·자녀 상",
    clause: "11.5",
    min: 0,
    max: 5_000_000,
  },
  "welfare.event_funeral_far": {
    value: 100_000,
    unit: "원",
    label: "직원 경조금: 조부모·형제자매 상",
    clause: "11.5",
    min: 0,
    max: 5_000_000,
  },
  "payroll.pay_day": {
    value: 10,
    unit: "일(매월)",
    label: "급여 지급일",
    clause: "11.5",
    min: 1,
    max: 28,
  },
  "wage.minimum_hourly": {
    value: 10_320,
    unit: "원(시간당)",
    label: "최저임금(시급)",
    clause: "11.5",
    min: 1,
  },
  "ins.pension_rate": {
    value: 4750,
    unit: "÷1000 %(4750=4.75%)",
    label: "국민연금 근로자 요율",
    clause: "11.5",
    min: 0,
    max: 20000,
  },
  "ins.health_rate": {
    value: 3595,
    unit: "÷1000 %(3595=3.595%)",
    label: "건강보험 근로자 요율",
    clause: "11.5",
    min: 0,
    max: 20000,
  },
  "ins.ltc_ratio": {
    value: 13140,
    unit: "÷1000 %(건강보험료 대비)",
    label: "장기요양보험료율",
    clause: "11.5",
    min: 0,
    max: 50000,
  },
  "ins.employment_rate": {
    value: 900,
    unit: "÷1000 %(900=0.9%)",
    label: "고용보험 근로자 요율",
    clause: "11.5",
    min: 0,
    max: 5000,
  },
  "ins.pension_cap": {
    value: 6_370_000,
    unit: "원(월)",
    label: "국민연금 기준소득월액 상한",
    clause: "11.5",
    min: 1,
  },
  "ins.pension_floor": {
    value: 400_000,
    unit: "원(월)",
    label: "국민연금 기준소득월액 하한",
    clause: "11.5",
    min: 0,
  },
  "tax.meal_exempt": {
    value: 200_000,
    unit: "원(월)",
    label: "식대 비과세 한도",
    clause: "11.5",
    min: 0,
  },
  "tax.car_exempt": {
    value: 200_000,
    unit: "원(월)",
    label: "자가운전보조금 비과세 한도",
    clause: "11.5",
    min: 0,
  },
  "ins.employment_employer_rate": {
    value: 1150,
    unit: "÷1000 %(1150=1.15%)",
    label: "고용보험 회사 요율",
    clause: "11.5",
    min: 0,
    max: 5000,
  },
  "ins.accident_rate": {
    value: 0,
    unit: "÷1000 %(0=고지서로 따로 봄)",
    label: "산재보험료율",
    clause: "11.5",
    min: 0,
    max: 50000,
  },
  "tax.table_pension_rate": {
    value: 4500,
    unit: "÷1000 %(4500=4.5%)",
    label: "간이세액표 연금보험료 요율",
    clause: "11.5",
    min: 0,
    max: 20000,
  },
  "tax.table_pension_cap": {
    value: 5_900_000,
    unit: "원(월)",
    label: "간이세액표 연금 기준 상한",
    clause: "11.5",
    min: 0,
  },
  "tax.table_pension_floor": {
    value: 370_000,
    unit: "원(월)",
    label: "간이세액표 연금 기준 하한",
    clause: "11.5",
    min: 0,
  },
  "tax.child_one": {
    value: 12_500,
    unit: "원(월)",
    label: "자녀 1명 소득세 공제",
    clause: "11.5",
    min: 0,
  },
  "tax.child_two": {
    value: 29_160,
    unit: "원(월)",
    label: "자녀 2명 소득세 공제",
    clause: "11.5",
    min: 0,
  },
  "tax.child_more": {
    value: 25_000,
    unit: "원(월, 1명당)",
    label: "자녀 3명째부터 더 빼는 금액",
    clause: "11.5",
    min: 0,
  },
  "tax.childcare_exempt": {
    value: 200_000,
    unit: "원(월, 자녀 1명당)",
    label: "보육수당 비과세 한도",
    clause: "11.5",
    min: 0,
  },
  "tax.ot_exempt_pay_cap": {
    value: 2_600_000,
    unit: "원(월정액급여)",
    label: "생산직 연장수당 비과세 월급 기준",
    clause: "11.5",
    min: 0,
  },
  "tax.ot_exempt_annual": {
    value: 2_400_000,
    unit: "원(연)",
    label: "생산직 연장수당 비과세 연 한도",
    clause: "11.5",
    min: 0,
  },
  "tax.ot_exempt_prev_gross": {
    value: 37_000_000,
    unit: "원(직전 연도 총급여, 이하)",
    label: "생산직 연장수당 비과세 직전 연도 총급여 기준",
    clause: "11.5",
    min: 0,
  },
  "tax.group_ins_exempt": {
    value: 700_000,
    unit: "원(연)",
    label: "단체 보장성보험료 비과세 연 한도",
    clause: "11.5",
    min: 0,
  },
  "tax.discount_exempt": {
    value: 2_400_000,
    unit: "원(연)",
    label: "직원 할인 비과세 연 한도",
    clause: "11.5",
    min: 0,
  },
  "ins.durunuri_pay_cap": {
    value: 2_700_000,
    unit: "원(월 보수, 미만)",
    label: "두루누리 지원 월 보수 기준",
    clause: "11.5",
    min: 0,
  },
  "work.weekly_hours_warn": {
    value: 48,
    unit: "시간",
    label: "주간 근로시간 경고",
    clause: "11.4",
  },
  "work.overstay_minutes": {
    value: 30,
    unit: "분",
    label: "승인 없이 늦게 남음 판단",
    clause: "11.4",
    min: 0,
    max: 180,
  },
  // 대표 결정 2026-11-25: 등록 직원 수를 세어 자동 적용(2). 1·0은 노무사 판단 등으로 고정할 때
  "hr.headcount_5plus": {
    value: 2,
    unit: "(2=직원 수로 자동, 1=5명 이상, 0=5명 미만)",
    label: "상시 근로자 5명 이상",
    clause: "11.4",
    min: 0,
    max: 2,
  },
  // 일용근로자·기간제(대표 2026-12-23 '추천대로 진행')
  "tax.daily_deduct": { value: 150_000, unit: "원/일", label: "일용근로소득 근로소득공제", clause: "11.5", min: 0, max: 1_000_000 },
  "tax.daily_rate": { value: 6000, unit: "÷1000 %(6000=6%)", label: "일용근로소득 세율", clause: "11.5", min: 0, max: 50_000 },
  "tax.daily_credit": { value: 55_000, unit: "÷1000 %(55000=55%)", label: "일용근로소득 세액공제율", clause: "11.5", min: 0, max: 100_000 },
  "tax.small_skip": { value: 1000, unit: "원 미만", label: "소액부징수(원천징수 안 함)", clause: "11.5", min: 0, max: 10_000 },
  "hr.daily_regular_months": { value: 3, unit: "개월", label: "일용근로자 계속 고용 한도", clause: "11.5", min: 1, max: 12 },
  "hr.daily_gap_days": { value: 30, unit: "일", label: "일용 고용이 끊겼다고 보는 날 수", clause: "11.5", min: 7, max: 180 },
  "hr.daily_ins_days": { value: 8, unit: "일/월", label: "일용 국민연금·건강보험 가입 일수", clause: "11.5", min: 1, max: 31 },
  "hr.daily_ins_hours": { value: 60, unit: "시간/월", label: "일용 국민연금 가입 시간", clause: "11.5", min: 1, max: 300 },
  "ins.daily_pension_pay": { value: 2_200_000, unit: "원/월", label: "일용 국민연금 가입 소득", clause: "11.5", min: 0, max: 10_000_000 },
  "hr.contract_end_notice_days": { value: 30, unit: "일 전", label: "기간제 계약 끝나기 전 알림", clause: "11.5", min: 1, max: 120 },
  // 고정 연장근로수당(포괄 약정 + 차액 정산, 대표 결정 2026-11-25)
  "pay.fixed_ot_max_hours": {
    value: 52,
    unit: "시간/월",
    label: "고정 연장 약정 상한",
    clause: "11.5",
    min: 0,
    max: 52,
  },
  // 대표 2026-12-20 "계약서 총임금에 고정연장 금액을 더하라. 기본급이라 보면 된다": 고정 연장 금액은 매달 주는 기본급(통상시급에 넣음),
  // 실제 인정된 연장은 약정 시간을 빼지 않고 전부 따로 준다(차액 정산 없음). 0 = 예전 포괄 약정(약정액 보장 + 넘는 차액만)
  "pay.fixed_ot_as_base": { value: 1, unit: "(1=기본급으로 봄, 0=포괄 약정 차액 정산)", label: "고정 연장 금액을 기본급으로 보기", clause: "11.5", min: 0, max: 1 },
  // 대표 2026-12-20 "4대보험은 회사 전액부담하기로 함. 계약서상 임금에 포함되지 않았음": 근로자 몫 보험료를 회사가 내 준다(같은 금액 지급 줄, 과세)
  "pay.ins_by_company": { value: 1, unit: "(1=회사가 냄, 0=월급에서 뺌)", label: "4대 보험 근로자 몫 회사 부담", clause: "11.5", min: 0, max: 1 },
  "pay.year_end_by_company": { value: 1, unit: "(1=회사, 0=직원)", label: "연말정산 환급·추가 납부 회사 귀속", clause: "11.5", min: 0, max: 1 },
  "pay.tax_by_company": { value: 1, unit: "(1=회사가 냄, 0=월급에서 뺌)", label: "소득세 근로자 몫 회사 부담", clause: "11.5", min: 0, max: 1 },
  // 대표 2026-12-21 "그 외 직원은 연장근로수당은 시간당 27000원으로 동일하게 계산": 연장 1시간에 이 금액(가산 포함). 0 = 통상시급 × 1.5(법정)
  "pay.ot_hour_pay": { value: 27000, unit: "원/시간(0=통상시급×1.5)", label: "연장근로수당 시간당 금액", clause: "11.5", min: 0, max: 200000 },
  // 대표 2026-12-21 "법정 기준 알림을 설정에서 끈다", "기본 끔": 연장 시간당 금액이 직원의 통상시급 × 1.5보다 적을 때 급여대장 알림
  "pay.ot_legal_warn": { value: 0, unit: "(1=알림, 0=끔)", label: "연장 금액 법정 기준 알림", clause: "11.5", min: 0, max: 1 },
  "pay.fixed_ot_review_months": {
    value: 3,
    unit: "개월 연속",
    label: "고정 연장 약정 재검토 알림",
    clause: "11.5",
    min: 1,
    max: 12,
  },
  // 연차 사용 촉진(근로기준법 제61조) 자동 진행(대표 결정 2026-11-25)
  "leave.promote": {
    value: 1,
    unit: "(1=앱이 자동, 0=끔)",
    label: "연차 사용 촉진 자동",
    clause: "11.4",
    min: 0,
    max: 1,
  },
  "leave.small_annual_days": {
    value: 15,
    unit: "일(5명 미만일 때)",
    label: "사내 연차 일수",
    clause: "11.4",
    min: 0,
    max: 25,
  },
  "competency.min_solo_level": {
    value: 2,
    unit: "단계",
    label: "단독 배정 최소 역량",
    clause: "11.2",
    min: 1,
    max: 4,
  },
  // 앱 안에 박혀 있던 인사 숫자(대표 2026-12-04 모든 기준을 설정으로, 4묶음)
  "competency.mentor_level": {
    value: 3,
    unit: "단계",
    label: "지도자 최소 역량",
    clause: "11.2",
    min: 1,
    max: 4,
  },
  "competency.inspector_level": {
    value: 3,
    unit: "단계",
    label: "최종 검사자 최소 역량('검사')",
    clause: "11.2",
    min: 1,
    max: 4,
  },
  // 앱 안에 박혀 있던 기준(대표 2026-12-09 "옮긴다"): 테크베이 요청 짝·관제 따라가기·역량 통계·배치도 학습·출퇴근 TV 주소
  "estimate.req_like_pct": { value: 60, unit: "% 이상 닮음", label: "줄 글·테크베이 요청 글 같다고 볼 닮음", clause: "4절", min: 30, max: 100 },
  "estimate.req_margin_pct": { value: 20, unit: "% 더 닮음", label: "지금 번호 요청보다 이만큼 더 닮으면 번호 알림", clause: "4절", min: 0, max: 100 },
  "techbay.follow_alert_fails": { value: 2, unit: "번 연달아", label: "관제 못 읽음 알림", clause: "부록 D", min: 1, max: 20 },
  "techbay.follow_tail_days": { value: 14, unit: "일", label: "작업 끝난 뒤 관제 더 읽는 기간", clause: "부록 D", min: 0, max: 60 },
  "competency.rsc_stat_days": { value: 30, unit: "일", label: "역량표 관제 작업 통계 기간", clause: "11.2", min: 7, max: 365 },
  "floor.learn_min": { value: 3, unit: "번 이상", label: "배치도 방 종류 배우는 최소 횟수", clause: "부록 D", min: 1, max: 50 },
  "floor.learn_share_pct": { value: 50, unit: "% 이상", label: "배치도 방 종류로 정하는 작업 비율", clause: "부록 D", min: 10, max: 100 },
  "floor.learn_cars": { value: 150, unit: "대", label: "배치도 배울 때 보는 최근 차", clause: "부록 D", min: 10, max: 2000 },
  "hr.tv_ip_hits": { value: 20, unit: "번", label: "TV 현황판 주소를 공업사 주소로 보는 접속 횟수", clause: "11.5", min: 3, max: 200 },
  "hr.tv_ip_window_min": { value: 30, unit: "분 안", label: "TV 현황판 주소 접속을 세는 시간", clause: "11.5", min: 5, max: 240 },
  "hr.onboard_window_days": {
    value: 120,
    unit: "일",
    label: "신입 온보딩 점검 기간(입사 뒤)",
    clause: "11.1",
    min: 30,
    max: 365,
  },
  "hr.training_hire_due_days": {
    value: 14,
    unit: "일 안",
    label: "채용 시 교육 기한(입사 뒤)",
    clause: "11.5",
    min: 1,
    max: 90,
  },
  "hr.training_hire_window_days": {
    value: 90,
    unit: "일 안",
    label: "채용 시 교육 대상(입사 뒤)",
    clause: "11.5",
    min: 1,
    max: 365,
  },
  "hr.training_effect_days": {
    value: 30,
    unit: "일 뒤",
    label: "교육 효과 확인",
    clause: "11.5",
    min: 1,
    max: 180,
  },
  "hr.training_pass_score": {
    value: 80,
    unit: "점 이상",
    label: "앱 개별 학습 합격 점수(처음 값)",
    clause: "11.5",
    min: 1,
    max: 100,
  },
  "hr.training_remind_days": {
    value: 3,
    unit: "일 전",
    label: "교육 기한 미리 알림",
    clause: "11.5",
    min: 0,
    max: 30,
  },
  // 주 52시간(연장 주 12시간) 넘는 연장 신청·지시를 막을지(대표 2026-12-20 "설정에서 주 52시간 제한 기본을 끔"). 끄면 막지 않고 주간 근로시간 경고만
  "leave.weekly_ot_cap": { value: 0, unit: "(1=막음, 0=안 막음)", label: "연장근무 주 12시간(주 52시간) 넘으면 막기", clause: "11.4", min: 0, max: 1 },
  "leave.overtime_after_days": {
    value: 7,
    unit: "일 안",
    label: "연장근무 사후 신청 기한",
    clause: "11.4",
    min: 1,
    max: 31,
  },
  "leave.late_report_days": {
    value: 30,
    unit: "일 안",
    label: "지각·결근 등 사후 신고 기한",
    clause: "11.4",
    min: 1,
    max: 90,
  },
  "leave.sick_proof_days": {
    value: 3,
    unit: "일 이상",
    label: "병가 진단서 필요",
    clause: "11.4",
    min: 1,
    max: 30,
  },
  // 앱 안에 박혀 있던 품질·안전·설비 숫자(5묶음)
  "nc.due_five_s": {
    value: 14,
    unit: "일",
    label: "부적합 시정 기한: 5S 점검에서 나온 것",
    clause: "8.11",
    min: 1,
    max: 90,
  },
  "nc.due_inspect": {
    value: 7,
    unit: "일",
    label: "부적합 시정 기한: 검사에서 나온 것",
    clause: "5",
    min: 1,
    max: 90,
  },
  "nc.due_equipment": {
    value: 14,
    unit: "일",
    label: "부적합 시정 기한: 설비 점검에서 나온 것",
    clause: "8",
    min: 1,
    max: 90,
  },
  "nc.quick_repeat": {
    value: 3,
    unit: "건 이상",
    label: "같은 유형 반복이면 '수정으로 끝' 못 함",
    clause: "Q.3",
    min: 2,
    max: 20,
  },
  "nc.quick_repeat_days": {
    value: 90,
    unit: "일 안",
    label: "같은 유형 반복을 세는 기간",
    clause: "Q.3",
    min: 7,
    max: 365,
  },
  "qms.goal_miss_months": {
    value: 2,
    unit: "개월 연속",
    label: "품질목표 미달이면 부적합 발행",
    clause: "Q.3",
    min: 1,
    max: 6,
  },
  "qms.goal_snapshot_day": {
    value: 5,
    unit: "일",
    label: "품질목표 앞달 집계 고정일",
    clause: "Q.3",
    min: 1,
    max: 28,
  },
  "qms.goal_overrun_pct": {
    value: 10,
    unit: "% 넘게",
    label: "품질목표 견적 초과율: 처음 견적보다 오른 비율",
    clause: "Q.3",
    min: 1,
    max: 100,
  },
  "qms.doc_review_days": {
    value: 365,
    unit: "일마다",
    label: "표준서·지침서 정기 검토 주기",
    clause: "Q.4",
    min: 30,
    max: 1095,
  },
  "qms.corr_due_days": {
    value: 7,
    unit: "일 안",
    label: "외부 문서 회신 기한(처음 값)",
    clause: "Q.5",
    min: 1,
    max: 60,
  },
  "survey.open_days": {
    value: 30,
    unit: "일",
    label: "고객 설문 응답 기간",
    clause: "6.2",
    min: 1,
    max: 180,
  },
  "survey.repeat_per_quarter": {
    value: 3,
    unit: "건 이상",
    label: "같은 유형 불만이 분기에 반복이면 경영 검토 안건",
    clause: "6.5",
    min: 2,
    max: 20,
  },
  "risk.ha_measure_score": {
    value: 4,
    unit: "점 이상",
    label: "위험성 평가: 감소 대책이 필요한 점수",
    clause: "9.1",
    min: 1,
    max: 9,
  },
  "risk.inc_report_hours": {
    value: 24,
    unit: "시간 안",
    label: "사고 보고서 작성 기한",
    clause: "9.3",
    min: 1,
    max: 168,
  },  // 고객·수리 나머지 숫자(6묶음)
  "insurance.request_business_days": {
    value: 1,
    unit: "영업일",
    label: "보험 손해사정 요청 기한(입고 뒤)",
    clause: "12.3",
    min: 0,
    max: 10,
  },
  "insurance.claim_business_days": {
    value: 3,
    unit: "영업일",
    label: "보험 청구 기한(출고 뒤)",
    clause: "12.3",
    min: 0,
    max: 30,
  },
  "consult.consent_link_days": {
    value: 3,
    unit: "일",
    label: "고객 개인정보 동의 링크 열림",
    clause: "1",
    min: 1,
    max: 30,
  },
  "carbook.link_days": {
    value: 90,
    unit: "일",
    label: "내 차 수첩 링크 열림",
    clause: "13",
    min: 7,
    max: 365,
  },
  "carbook.km_per_day": {
    value: 40,
    unit: "km",
    label: "내 차 수첩: 하루 주행거리를 모를 때 쓰는 값",
    clause: "13",
    min: 1,
    max: 500,
  },
  "diagnosis.damage_photo_max": {
    value: 6,
    unit: "장",
    label: "손상 부위(진단 줄)마다 사진",
    clause: "2",
    min: 1,
    max: 30,
  },
  // 손상 부위도(견적서·정비명세서 인쇄 붙임 쪽)에서 위치·정도 칸 감추기(대표 2026-12-04 '위치와 정도는 감춰라'). 1=감춤, 0=보임
  "diagnosis.print_hide_detail": {
    value: 1,
    unit: "(1=감춤, 0=보임)",
    label: "손상 부위도 인쇄에서 위치·정도 감추기",
    clause: "2",
    min: 0,
    max: 1,
  },
  // 진단 줄에 세부 위치(칸 이름: 가운데·정가운데·위 앞 등) 글 보이기(대표 2026-12-10 "사실상 쓰고 있지 않다"). 0=쪽만, 1=칸 이름
  "diagnosis.show_cells": {
    value: 0,
    unit: "(1=보임, 0=쪽만)",
    label: "진단 줄에 세부 위치 글 보이기",
    clause: "2",
    min: 0,
    max: 1,
  },
  "supplier.nts_fresh_days": {
    value: 7,
    unit: "일",
    label: "협력업체 휴·폐업 결과를 다시 확인하는 때",
    clause: "7",
    min: 1,
    max: 90,
  },
  "stock.quote_similar_pct": {
    value: 72,
    unit: "% 이상",
    label: "견적서 올리기: 같은 품목으로 보는 이름 닮음",
    clause: "7",
    min: 50,
    max: 100,
  },
  // 대표 2026-12-18: 거래명세서 줄 ↔ 우리 발주 줄 짝 = 같은 업체·수량·단가, 명세서 날짜가 발주일 이후 이 날수 안(앞서면 뺌)
  "stock.trade_pair_days": {
    value: 30,
    unit: "일 안",
    label: "거래명세서 줄 짝 맞추기: 발주일 뒤",
    clause: "7",
    min: 1,
    max: 120,
  },

  "auth.lock_attempts": {
    value: 5,
    unit: "회",
    label: "로그인 실패 잠금",
    clause: "설계 9.1",
    min: 3,
    max: 20,
  },
  "auth.lock_minutes": {
    value: 15,
    unit: "분",
    label: "잠금 시간",
    clause: "설계 9.1",
    min: 1,
  },
  // 주소별 자동 차단(대표 2026-12-14 '내 IP 를 왜 막았나'): 코드에 박혀 있던 기준을 정책값으로. 처음 값은 그때 값 그대로
  "auth.flood_per_min": { value: 600, unit: "번/1분", label: "요청 폭주로 막는 기준(한 주소)", clause: "설계 9.1", min: 100, max: 100000 },
  "auth.flood_trusted_per_min": { value: 3000, unit: "번/1분", label: "요청 폭주 기준(공업사 인터넷·로그인한 직원 주소)", clause: "설계 9.1", min: 100, max: 100000 },
  "auth.flood_block_minutes": { value: 60, unit: "분", label: "요청 폭주로 막는 시간", clause: "설계 9.1", min: 1, max: 24 * 60 },
  "auth.ip_login_fails": { value: 10, unit: "번/10분", label: "로그인 실패로 주소 막기(여러 계정 합쳐)", clause: "설계 9.1", min: 3, max: 1000 },
  "auth.scan_per_min": { value: 20, unit: "번/1분", label: "취약점 찾기로 주소 막기(하루)", clause: "설계 9.1", min: 3, max: 1000 },
  "auth.temp_password_days": {
    value: 7,
    unit: "일",
    label: "임시 비밀번호 유효 기간",
    clause: "설계 9.1",
    min: 1,
    max: 30,
  },
} satisfies Record<string, Def>;

export type PolicyKey = keyof typeof DEFAULT_POLICY;
export type Policy = Record<PolicyKey, number>;

export const POLICY_KEYS = Object.keys(DEFAULT_POLICY) as PolicyKey[];
export const isPolicyKey = (k: string): k is PolicyKey => k in DEFAULT_POLICY;

export function defaultPolicy(): Policy {
  return Object.fromEntries(
    POLICY_KEYS.map((k) => [k, DEFAULT_POLICY[k].value]),
  ) as Policy;
}

/** onDate 에 시행 중인 값 전체 */
export async function loadPolicy(
  db: Db,
  onDate = seoulDate(),
): Promise<Policy> {
  const rows = await db
    .select({ key: policySetting.key, value: policySetting.value })
    .from(policySetting)
    .where(lte(policySetting.effectiveFrom, onDate))
    .orderBy(policySetting.effectiveFrom, policySetting.createdAt);
  const p = defaultPolicy();
  for (const r of rows)
    if (isPolicyKey(r.key) && typeof r.value === "number") p[r.key] = r.value;
  return p;
}

export async function policyHistory(db: Db, key: PolicyKey) {
  return db
    .select({
      value: policySetting.value,
      effectiveFrom: policySetting.effectiveFrom,
      revisionRequestNo: policySetting.revisionRequestNo,
      reason: policySetting.reason,
      changedBy: appUser.name,
      createdAt: policySetting.createdAt,
    })
    .from(policySetting)
    .leftJoin(appUser, eq(appUser.id, policySetting.changedBy))
    .where(eq(policySetting.key, key))
    .orderBy(desc(policySetting.createdAt));
}

export class PolicyError extends UserError {}

export type PolicyChangeInput = {
  key: string;
  value: number;
  effectiveFrom: string;
  reason: string;
  revisionRequestNo?: string | null;
};

/** 정책값 변경. 권한(대표) 확인은 호출하는 쪽에서 한다 */
export async function changePolicy(
  db: Db,
  actorId: string,
  input: PolicyChangeInput,
  today = seoulDate(),
  /** 법령 개정 새 값 후보를 늦게 적용할 때만: 지난 시행일부터(대표 2026-12-23 "시행일 이후 변경하지 않으면?") */
  opts: { allowPast?: boolean } = {},
) {
  if (!isPolicyKey(input.key)) throw new PolicyError("알 수 없는 정책값");
  const def: Def = DEFAULT_POLICY[input.key];
  if (!Number.isInteger(input.value))
    throw new PolicyError(`${def.label}: 정수로 입력해 주세요`);
  if (input.value < (def.min ?? 0))
    throw new PolicyError(`${def.label}: ${def.min ?? 0} 이상이어야 합니다`);
  if (def.max != null && input.value > def.max)
    throw new PolicyError(`${def.label}: ${def.max} 이하여야 합니다`);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(input.effectiveFrom) ||
    (input.effectiveFrom < today && !opts.allowPast)
  ) {
    throw new PolicyError("시행일은 오늘 이후 날짜여야 합니다");
  }
  if (!input.reason.trim()) throw new PolicyError("변경 사유를 적어 주세요");
  const before = (await loadPolicy(db, input.effectiveFrom))[input.key];
  if (before === input.value) throw new PolicyError("현재 값과 같습니다");
  await db.transaction(async (tx) => {
    await tx.insert(policySetting).values({
      key: input.key,
      value: input.value,
      effectiveFrom: input.effectiveFrom,
      reason: input.reason.trim(),
      revisionRequestNo: input.revisionRequestNo?.trim() || null,
      changedBy: actorId,
    });
    await writeAudit(tx, {
      actorId,
      action: "policy.change",
      entityType: "policy",
      entityId: input.key,
      before: { value: before },
      after: {
        value: input.value,
        effectiveFrom: input.effectiveFrom,
        revisionRequestNo: input.revisionRequestNo ?? null,
      },
    });
  });
}

/** 설정 화면용: 현재 값과 시행 예정인 변경 */
export async function policyOverview(db: Db, onDate = seoulDate()) {
  const current = await loadPolicy(db, onDate);
  const pending = await db
    .select({
      key: policySetting.key,
      value: policySetting.value,
      effectiveFrom: policySetting.effectiveFrom,
    })
    .from(policySetting)
    .where(gt(policySetting.effectiveFrom, onDate))
    .orderBy(policySetting.effectiveFrom);
  return POLICY_KEYS.map((key) => ({
    key,
    ...DEFAULT_POLICY[key],
    defaultValue: DEFAULT_POLICY[key].value,
    value: current[key],
    scheduled: pending.filter((p) => p.key === key && p.effectiveFrom > onDate),
  }));
}

/** 테크베이 요청 글 짝 맞추기 기준(정책값 %, 대표 2026-12-09) */
export const reqCut = (p: Policy) => ({ like: p["estimate.req_like_pct"] / 100, margin: p["estimate.req_margin_pct"] / 100 });
