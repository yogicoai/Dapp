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
export type IosNativeDetail = { type?: unknown; url?: unknown; cancelled?: unknown; error?: unknown };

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
