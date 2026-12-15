import { NextResponse } from "next/server";
import { anonBillingDb, appStoreDepsFromEnv } from "@/lib/app-store-env";
import { notificationStatus, recordAppleNotification } from "@/lib/app-store-server";

/** 본문 상한 — 알림은 거래·갱신 JWS 를 품어 2~3만 자쯤 */
const MAX_BODY = 200_000;

/**
 * POST /api/billing/apple/notifications { signedPayload } — 애플 서버 알림(App Store Server Notifications V2).
 * App Store Connect → 앱 정보 → App Store 서버 알림(프로덕션·샌드박스)에 이 주소를 넣는다.
 *
 * 갱신·환불·해지 등을 앱을 열지 않아도 받는다. 애플 서명을 확인하고 안의 거래를 적기만 한다
 * (반영은 회원이 화면을 열 때 /api/billing/apple/sync). 적었거나 일부러 버린 알림은 200,
 * 못 적었으면 200 이 아닌 코드 — 애플이 나중에 다시 보낸다.
 */
export async function POST(request: Request) {
  let body: Record<string, unknown> = {};
  try {
    const text = await request.text();
    if (text.length <= MAX_BODY) {
      const raw: unknown = JSON.parse(text);
      if (raw && typeof raw === "object" && !Array.isArray(raw)) body = raw as Record<string, unknown>;
    }
  } catch {
    /* 아래에서 모양으로 거절한다 */
  }

  const deps = appStoreDepsFromEnv();
  const db = anonBillingDb();
  if (!deps || !db) return NextResponse.json({ ok: false }, { status: 503 });

  const a = await recordAppleNotification(db, body.signedPayload, deps);
  return NextResponse.json({ ok: a.ok }, { status: notificationStatus(a) });
}
