// 사무실 대기 서버(deploy/standby/standby.sh push)가 미리 만든 앱 이미지로 부른다: 대표(공장장) 휴대폰 앱 알림(문자 아님).
//   docker run --rm --network deploy_default -e DATABASE_URL=… auto-body-shop-app node_modules/.bin/tsx scripts/standby-push.ts owner|manager
// 데이터베이스는 읽기만 한다(복제본).
import { connect } from "@/db/client";
import { sendStandbyPush } from "@/modules/platform/standby-push";

const who = process.argv[2] === "manager" ? "manager" : "owner";
const db = await connect();
const r = await sendStandbyPush(db, who);
console.log(r.sent > 0 ? `휴대폰 알림 보냄 ${r.sent}/${r.devices}대` : `휴대폰 알림 못 보냄: ${r.error}`);
process.exit(r.sent > 0 ? 0 : 1);
