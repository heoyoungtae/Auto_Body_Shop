# 주기 작업(앱 설계서 8.6): 매일 07:00(한국 시각) daily(세션 정리·챙길 상담 알림), 16:00 reminders(예약 전날 안내), 12:00·17:00 알림 묶음. 1차부터 10:00 점검 누락·설문 같은 작업을 더한다.
call() {
  curl -fsS -m 300 -X POST -H "Authorization: Bearer $JOBS_TOKEN" "http://app:3000/api/jobs/$1" -o /dev/null \
    && echo "$(date '+%F %R') $1 ok" || echo "$(date '+%F %R') $1 실패"
}
while true; do
  hm=$(date +%H%M)
  [ "$hm" = "0700" ] && call daily
  [ "$hm" = "1600" ] && call reminders
  # 급하지 않은 알림 묶음(설정 › 간소화 '알림 하루 2번 묶기'. 꺼져 있으면 아무것도 안 함)
  [ "$hm" = "1200" ] && call digest_noon
  [ "$hm" = "1700" ] && call digest_eve
  # 바이러스 검사(백신이 있는 미니 PC 만, 없으면 아무것도 안 함). 21:30 자동 올리기와 겹치지 않게 새벽
  [ "$hm" = "0300" ] && call virus_scan
  # 법령 개정 확인·근거 조문 받기(법제처). 못 돌았으면 07:00 daily 가 한 번 더 한다
  [ "$hm" = "0430" ] && call law_watch
  # 약속 점검: 늘 지켜져야 할 약속에 어긋난 것 모으기(새로 생기면 개발자 Q&A 로 자동으로 묻기)
  [ "$hm" = "0530" ] && call promise_check
  s=$(date +%S | sed 's/^0//')
  sleep $((60 - s))
done
