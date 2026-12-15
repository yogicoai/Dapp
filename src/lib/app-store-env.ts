/**
 * 애플 결제 경로가 쓰는 준비물 — 서버 열쇠(구글과 같은 것), 관리실 요금제 값, 로그인 없이 쓰는 DB 연결.
 * 열쇠가 없으면 null — 경로가 '준비 전'으로 답한다(앱은 거래를 끝내지 않고 다음에 다시 보낸다).
 */
import { createClient } from "@supabase/supabase-js";
import type { AppStoreDeps } from "./app-store-server";
import { billingServerKey } from "./google-play";
import type { BillingDb, BillingTerms } from "./google-play-server";
import { getOfferView } from "./offer-settings-server";

export function appStoreDepsFromEnv(): AppStoreDeps | null {
  const key = billingServerKey();
  if (!key) return null;
  let terms: Promise<BillingTerms> | null = null;
  return {
    key,
    now: () => Date.now(),
    // 반영할 때만 읽는다 — 관리실 '요금제·가격' 값(매달 권수·그리기 토큰·스타트팩 구성·크레딧 묶음)
    terms: () =>
      (terms ??= getOfferView().then((v) => ({
        monthly: v.plans.monthly,
        yearly: v.plans.yearly,
        starter: v.plans.starter,
        creditPacks: v.creditPacks,
      }))),
  };
}

/**
 * 로그인 없는 DB 연결(익명 키) — 앱·애플 알림이 보낸 거래를 app_store_record 로 적을 때만 쓴다.
 * 그 함수는 서버 열쇠가 맞아야 돌고, 이용권은 주지 않는다. 요청마다 새로 만든다(세션을 남기지 않는다).
 */
export function anonBillingDb(): BillingDb | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anon) return null;
  return createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } });
}
