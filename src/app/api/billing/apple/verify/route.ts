import { NextResponse } from "next/server";
import { anonBillingDb, appStoreDepsFromEnv } from "@/lib/app-store-env";
import { recordAppleTransaction } from "@/lib/app-store-server";

/** 본문 상한 — 거래 JWS 는 보통 5~7천 자 */
const MAX_BODY = 64_000;

/**
 * POST /api/billing/apple/verify { jws, source, appAccountToken? } — 아이폰 앱이 산 거래를 바로 보낸다
 * (로그인 없이, docs/ios-bridge.md 3-5). 애플 서명을 확인하고 적기만 한다 — 반영은 회원 화면의 /api/billing/apple/sync.
 *
 * 답은 늘 200 { ok, finish, code? } — 앱은 200 일 때만 답을 읽고, finish 가 true 일 때만 거래를 끝낸다.
 * 못 적었으면 finish:false(앱이 다음에 다시 보낸다). JWS 는 로그에 남기지 않는다.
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
  if (!deps || !db) return NextResponse.json({ ok: false, finish: false, code: "not-ready" });

  const a = await recordAppleTransaction(db, { jws: body.jws, appAccountToken: body.appAccountToken }, deps);
  return NextResponse.json({ ok: a.ok, finish: a.finish, ...(a.code ? { code: a.code } : {}) });
}
