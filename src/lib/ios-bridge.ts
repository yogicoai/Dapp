/**
 * 아이폰 앱(WKWebView, 2026-12-14)과 웹이 주고받는 약속 — 사람이 읽는 설명은 docs/ios-bridge.md(둘이 같아야 한다).
 *
 * 왜: 구글은 앱에 박힌 웹 화면(WKWebView)에서 하는 로그인을 막는다(403 disallowed_useragent).
 *     그래서 아이폰 앱에서는 구글 로그인을 iOS 로그인 창(ASWebAuthenticationSession)으로 연다.
 *     안드로이드 앱은 크롬(TWA)이라 해당되지 않는다(lib/auth 구글 로그인 설명).
 *
 *  웹 → 앱: window.webkit.messageHandlers.familitale.postMessage({ type: "googleLogin", url })
 *           url = Supabase 가 만든 구글 로그인 주소(돌아올 곳 kr.yogico.voicestory://login)
 *  앱 → 웹: window.dispatchEvent(new CustomEvent("familitale-native", { detail }))
 *           detail = { type: "googleLogin", url: "kr.yogico.voicestory://login#access_token=…" }  성공(돌아온 주소 그대로)
 *                  | { type: "googleLogin", cancelled: true }                                   사용자가 창을 닫음
 *                  | { type: "googleLogin", error: "…" }                                       그 밖의 실패
 *
 * 다리(familitale)가 없으면(웹·안드로이드·다리 넣기 전 아이폰 빌드) 지금까지처럼 화면을 구글로 넘긴다.
 * Supabase → Authentication → URL Configuration → Redirect URLs 에 kr.yogico.voicestory://login 이 있어야 한다
 * (없으면 Supabase 가 사이트 첫 화면으로 돌려보내 로그인 창이 닫히지 않는다).
 *
 * 순수 파일 — node --test 가 그대로 읽는다.
 */

/** 앱이 WKWebView 에 등록하는 메시지 받는 곳 이름 */
export const IOS_BRIDGE_NAME = "familitale";
/** 로그인 창이 끝났다고 알아보는 주소 이름(번들 ID 와 같게) */
export const IOS_URL_SCHEME = "kr.yogico.voicestory";
/** 구글 로그인 뒤 Supabase 가 돌려보낼 주소 — 앱의 로그인 창이 이 주소를 보면 닫는다 */
export const IOS_LOGIN_CALLBACK = `${IOS_URL_SCHEME}://login`;
/** 앱이 웹에 알릴 때 쓰는 이벤트 이름 */
export const IOS_NATIVE_EVENT = "familitale-native";

export type IosBridge = { postMessage(message: unknown): void };
/** 앱이 보내는 detail — 앱이 보낸 값이라 모양을 믿지 않고 하나씩 본다 */
export type IosNativeDetail = {
  type?: unknown;
  url?: unknown;
  cancelled?: unknown;
  error?: unknown;
  // appleLogin(2절)
  idToken?: unknown;
  authorizationCode?: unknown;
  givenName?: unknown;
  familyName?: unknown;
  // 애플 결제(3절) — products · purchase · restore · purchaseUpdated
  productId?: unknown;
  ok?: unknown;
  pending?: unknown;
  count?: unknown;
  products?: unknown;
  missing?: unknown;
};

const toHex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

/**
 * 애플 로그인 nonce(2절) — 무작위 값(raw)은 웹이 들고 있다가 Supabase 에 보내고, 그 SHA-256 16진수(hashed)를 앱에 넘긴다.
 * 애플은 hashed 를 토큰에 그대로 넣고, Supabase 는 raw 의 해시와 맞춰 본다 — 남이 가로챈 토큰을 다른 기기에서 못 쓰게.
 */
export async function makeAppleNonce(): Promise<{ raw: string; hashed: string }> {
  const bytes = new Uint8Array(32);
  globalThis.crypto.getRandomValues(bytes);
  const raw = toHex(bytes);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(raw));
  return { raw, hashed: toHex(new Uint8Array(digest)) };
}

/** 다리가 있는 아이폰 앱 안이면 다리, 아니면 null */
export function getIosBridge(w: unknown = typeof window === "undefined" ? undefined : window): IosBridge | null {
  const handlers = (w as { webkit?: { messageHandlers?: Record<string, unknown> } } | undefined)?.webkit?.messageHandlers;
  const h = handlers?.[IOS_BRIDGE_NAME] as Partial<IosBridge> | undefined;
  return h && typeof h.postMessage === "function" ? (h as IosBridge) : null;
}

export type IosLoginCallback =
  | { kind: "session"; accessToken: string; refreshToken: string }
  | { kind: "error"; message: string }
  | { kind: "invalid" };

/**
 * 앱이 돌려준 주소에서 로그인 값을 꺼낸다 — 우리 앱 주소(kr.yogico.voicestory://login)만 받는다.
 * Supabase 는 값을 # 뒤에 붙여 보낸다(access_token·refresh_token). 실패면 error·error_description(# 또는 ? 뒤).
 */
export function parseIosLoginCallback(url: unknown): IosLoginCallback {
  if (typeof url !== "string" || !url.startsWith(IOS_LOGIN_CALLBACK)) return { kind: "invalid" };
  const rest = url.slice(IOS_LOGIN_CALLBACK.length);
  // 바로 뒤는 '/', '?', '#' 또는 끝 — kr.yogico.voicestory://login-evil 같은 주소는 받지 않는다
  if (rest && !/^[/?#]/.test(rest)) return { kind: "invalid" };
  const hashAt = rest.indexOf("#");
  const before = hashAt >= 0 ? rest.slice(0, hashAt) : rest;
  const hash = new URLSearchParams(hashAt >= 0 ? rest.slice(hashAt + 1) : "");
  const qAt = before.indexOf("?");
  const query = new URLSearchParams(qAt >= 0 ? before.slice(qAt + 1) : "");
  const get = (k: string) => hash.get(k) ?? query.get(k);
  const err = get("error_description") || get("error");
  if (err) return { kind: "error", message: err };
  const accessToken = get("access_token");
  const refreshToken = get("refresh_token");
  if (accessToken && refreshToken) return { kind: "session", accessToken, refreshToken };
  return { kind: "invalid" };
}

/* ───────────────────────── 3절 애플 결제(StoreKit 2) ─────────────────────────
 * 웹 → 앱: { type: "products", productIds } · { type: "purchase", productId, appAccountToken } ·
 *          { type: "restore", appAccountToken } · { type: "manageSubscriptions" }
 * 앱 → 웹: 아래 read* 가 읽는다. 산 거래(JWS)는 앱이 서버로 바로 보낸다 — 웹은 거래 값을 만지지 않는다.
 */

/** 앱이 알려 준 상품 하나(3-1) — 값 글은 애플 결제 창과 같은 displayPrice 를 그대로 쓴다 */
export type IosProduct = { productId: string; displayName: string; displayPrice: string; kind: string; period: string | null };

export type IosProducts = { ok: true; products: IosProduct[]; missing: string[] } | { ok: false; error: string };

const shortText = (v: unknown, n = 120) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, n) : "");

/** 3-1 상품 값 — 모양이 틀린 줄은 버린다 */
export function readIosProducts(d: IosNativeDetail): IosProducts {
  if (typeof d.error === "string") return { ok: false, error: shortText(d.error) || "error" };
  if (!Array.isArray(d.products)) return { ok: false, error: "no products" };
  const products: IosProduct[] = [];
  for (const p of d.products) {
    if (!p || typeof p !== "object") continue;
    const x = p as Record<string, unknown>;
    const displayPrice = shortText(x.displayPrice, 40);
    if (typeof x.productId !== "string" || !x.productId || !displayPrice) continue;
    products.push({
      productId: x.productId,
      displayName: shortText(x.displayName, 80),
      displayPrice,
      kind: shortText(x.kind, 30),
      period: typeof x.period === "string" && /^P\d+[DWMY]$/.test(x.period) ? x.period : null,
    });
  }
  const missing = Array.isArray(d.missing) ? d.missing.filter((m): m is string => typeof m === "string") : [];
  return { ok: true, products, missing };
}

export type IosPurchaseResult =
  | { kind: "ok"; productId: string | null }
  | { kind: "cancelled"; productId: string | null }
  | { kind: "pending"; productId: string | null }
  | { kind: "error"; productId: string | null; code: string };

/** 3-2 사기 결과 — ok(서버까지 적힘) · cancelled · pending(보호자 승인 대기) · error(까닭) */
export function readIosPurchase(d: IosNativeDetail): IosPurchaseResult {
  const productId = typeof d.productId === "string" ? d.productId : null;
  if (d.ok === true) return { kind: "ok", productId };
  if (d.cancelled === true) return { kind: "cancelled", productId };
  if (d.pending === true) return { kind: "pending", productId };
  return { kind: "error", productId, code: shortText(d.error) || "unknown" };
}

export type IosRestoreResult = { kind: "ok"; count: number } | { kind: "cancelled" } | { kind: "error"; code: string };

/** 3-3 구입 복원 결과 — count 는 서버가 받아 준 거래 수 */
export function readIosRestore(d: IosNativeDetail): IosRestoreResult {
  if (d.ok === true) {
    const n = typeof d.count === "number" && Number.isFinite(d.count) && d.count > 0 ? Math.floor(d.count) : 0;
    return { kind: "ok", count: n };
  }
  if (d.cancelled === true) return { kind: "cancelled" };
  return { kind: "error", code: shortText(d.error) || "unknown" };
}

/**
 * 사기 실패 까닭(앱 · 서버 /api/billing/apple/verify 의 code) → 화면 문구.
 * 앱은 확인된 거래만 서버에 보내므로, 서버 쪽 실패는 '결제는 됐는데 반영이 늦다'로 안내한다(앱이 다음에 다시 보낸다).
 */
export function iosPayErrorMessage(code: string): string {
  switch (code) {
    case "other-owner":
      return "이 애플 계정으로 산 것은 다른 회원 계정에 이어져 있어요. 그 계정으로 로그인하면 그대로 써요.";
    case "xcode":
      return "시험용 결제라 반영하지 않았어요.";
    case "invalid appAccountToken":
    case "bad request":
      return "로그인 정보를 확인하지 못했어요. 다시 로그인한 뒤 해 주세요.";
    case "product not found":
      return "지금은 이 상품을 살 수 없어요. 잠시 뒤 다시 해 주세요.";
    case "server":
    case "invalid":
    case "not-ready":
    case "db":
    case "product":
    case "bundle":
    case "unverified":
      return "결제는 됐어요. 반영이 늦어지고 있어요 — 잠시 뒤 앱을 다시 열면 들어와요.";
    default:
      return "결제를 끝내지 못했어요. 잠시 뒤 다시 해 주세요.";
  }
}
