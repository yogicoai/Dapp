/**
 * 애플 결제(App Store) — 거래 읽기 · 회원 id 꺼내기 (서버 전용 — 서명 확인은 apple-jws).
 *
 * 상품 ID 는 구글 플레이와 같다(lib/google-play-products — family_pass · family_pass_yearly · starter_pack ·
 * credit_pack_1·2·3). 아이폰 앱은 StoreKit 2 로 사고, 산 거래(애플 서명 JWS)를 서버에 보낸다(docs/ios-bridge.md 3절).
 * 시험: app-store.test.ts. 상대 경로만 쓴다 — node --test 가 @/ 별칭을 못 읽는다.
 */

/** 아이폰 앱 번들 ID — 거래가 우리 앱의 것인지 본다 */
export const APP_STORE_BUNDLE_ID = "kr.yogico.voicestory";

/** 애플 거래(JWSTransactionDecodedPayload)에서 우리가 쓰는 것만 */
export type AppleTransaction = {
  transactionId: string;
  originalTransactionId: string;
  productId: string;
  bundleId: string;
  /** Production · Sandbox(TestFlight·심사) · Xcode(로컬 .storekit 시험) */
  environment: string;
  purchaseDate: number;
  /** 구독만 — 이 거래가 끝나는 때(ms) */
  expiresDate: number | null;
  /** 환불·취소된 때(ms) */
  revocationDate: number | null;
  /** 산 회원 id(웹이 넘긴 Supabase 회원 id, 소문자 UUID) */
  appAccountToken: string | null;
  quantity: number;
  /** 원(KRW 일 때만) — 애플은 1000배 값(milliunits)으로 준다 */
  priceWon: number | null;
};

const ID_RE = /^[0-9]{1,30}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 회원 id 모양(UUID)이면 소문자로, 아니면 null */
export function uuidOrNull(v: unknown): string | null {
  return typeof v === "string" && UUID_RE.test(v) ? v.toLowerCase() : null;
}

const ms = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.round(v) : null);

/** 서명을 확인한 내용 → 거래. 꼭 있어야 할 것이 없거나 모양이 틀리면 null. */
export function readAppleTransaction(p: Record<string, unknown>): AppleTransaction | null {
  const transactionId = p.transactionId;
  const originalTransactionId = p.originalTransactionId;
  const purchaseDate = ms(p.purchaseDate);
  if (typeof transactionId !== "string" || !ID_RE.test(transactionId)) return null;
  if (typeof originalTransactionId !== "string" || !ID_RE.test(originalTransactionId)) return null;
  if (typeof p.productId !== "string" || p.productId.length > 100) return null;
  if (typeof p.bundleId !== "string" || typeof p.environment !== "string" || purchaseDate === null) return null;
  const q = p.quantity;
  const priceWon =
    p.currency === "KRW" && typeof p.price === "number" && Number.isFinite(p.price) && p.price >= 0
      ? Math.round(p.price / 1000)
      : null;
  return {
    transactionId,
    originalTransactionId,
    productId: p.productId,
    bundleId: p.bundleId,
    environment: p.environment,
    purchaseDate,
    expiresDate: ms(p.expiresDate),
    revocationDate: ms(p.revocationDate),
    appAccountToken: uuidOrNull(p.appAccountToken),
    quantity: typeof q === "number" && Number.isInteger(q) && q > 1 ? Math.min(q, 20) : 1,
    priceWon,
  };
}

/** 이 거래가 지금 이용권을 주나 — 취소되지 않았고(구독이면) 아직 안 끝났다 */
export function isEntitled(t: Pick<AppleTransaction, "expiresDate" | "revocationDate">, now: number): boolean {
  if (t.revocationDate !== null) return false;
  return t.expiresDate === null || t.expiresDate > now;
}
