/**
 * 아이폰 앱(StoreKit 2) 안에서 애플 결제로 사기 — 화면 쪽(2026-12-14, docs/ios-bridge.md 3절).
 *
 * 웹은 앱의 다리(familitale)에 products · purchase · restore · manageSubscriptions 를 보내고 앱의 알림(familitale-native)을 기다린다.
 * 산 거래(JWS)는 앱이 서버(api/billing/apple/verify)로 바로 보낸다 — 웹은 거래 값을 만지지도 저장하지도 않는다.
 * 앱이 '적혔다'고 알리면 웹이 서버(api/billing/apple/sync)에 반영을 맡기고 요금제·잔액을 다시 읽는다.
 * 애플로 산 회원의 갱신·환불은 화면을 옮길 때 10분에 한 번 맞춘다(syncAppleSoon — 웹·안드로이드에서도: 같은 계정이면 그대로 쓰게).
 *
 * 서버 파일(lib/app-store-server · apple-jws — 서버 전용 암호 모듈을 쓴다)은 가져오지 않는다. 상품 표는 lib/google-play-products(구글과 같은 ID).
 * 지키는 검사: app-store.guard.test.ts.
 */
import { CREDITS_CHANGED_EVENT, PLAN_REFRESH_EVENT, markPlayBuyer, registerPlaySync } from "./billing-sync-gate";
import { SELLING_NOW } from "./google-play-products";
import {
  IOS_NATIVE_EVENT,
  getIosBridge,
  iosPayErrorMessage,
  readIosProducts,
  readIosPurchase,
  readIosRestore,
  type IosNativeDetail,
  type IosProduct,
} from "./ios-bridge";
import { activePlanKey, isMemberPlanKey, type MemberPlanKey } from "./member-plan";
import { forgetMyPlanKey } from "./member-plan-client";
import { authedFetch, currentUid } from "./supabase";

const JSON_HEADERS = { "content-type": "application/json" };

export type AppleActive = { productId: string; expiresAt: string };

export type AppleStatus =
  /** 다리가 없거나(웹·안드로이드·옛 아이폰 빌드) 상품을 못 찾았거나 서버가 준비 전 — reason 은 확인 코드 */
  | { kind: "unavailable"; reason: string }
  | { kind: "login" }
  | {
      kind: "ready";
      /** 앱(App Store)에서 찾은 상품 ID */
      items: readonly string[];
      /** 상품 ID → 애플 결제 창 값(displayPrice, "₩9,900") — 아이폰 앱 화면은 이 값만 쓴다(3-1) */
      prices: Readonly<Record<string, string>>;
      products: readonly IosProduct[];
      plan: MemberPlanKey | null;
      endsAt: string | null;
      active: AppleActive | null;
      starterOwned: boolean;
    };

type SyncBody = {
  ready?: boolean;
  plan?: unknown;
  endsAt?: unknown;
  applied?: unknown;
  active?: AppleActive | null;
  starterOwned?: boolean;
};

const unavailable = (reason: string): AppleStatus => ({ kind: "unavailable", reason });

/** 앱의 알림 하나를 기다린다 — match 가 맞는 첫 알림, timeoutMs 가 지나면 null */
function waitNative(match: (d: IosNativeDetail) => boolean, timeoutMs: number): Promise<IosNativeDetail | null> {
  return new Promise((resolve) => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<unknown>).detail;
      if (d && typeof d === "object" && match(d as IosNativeDetail)) done(d as IosNativeDetail);
    };
    const timer = setTimeout(() => done(null), timeoutMs);
    function done(d: IosNativeDetail | null) {
      window.removeEventListener(IOS_NATIVE_EVENT, on);
      clearTimeout(timer);
      resolve(d);
    }
    window.addEventListener(IOS_NATIVE_EVENT, on);
  });
}

/** 3-1 앱에 상품 값을 묻는다 */
async function askProducts(): Promise<{ ok: true; products: IosProduct[] } | { ok: false; reason: string }> {
  const ios = getIosBridge();
  if (!ios) return { ok: false, reason: "no-bridge" };
  const wait = waitNative((d) => d.type === "products", 10_000);
  ios.postMessage({ type: "products", productIds: [...SELLING_NOW] });
  const d = await wait;
  if (!d) return { ok: false, reason: "products-timeout" };
  const r = readIosProducts(d);
  if (!r.ok) return { ok: false, reason: `products (${r.error})` };
  return { ok: true, products: r.products.filter((p) => SELLING_NOW.includes(p.productId)) };
}

/** 서버에 반영을 맡긴다 — 로그인 그대로(authedFetch). 네트워크 오류면 null */
async function fetchSync(): Promise<{ status: number; body: SyncBody | null } | null> {
  try {
    const r = await authedFetch("/api/billing/apple/sync", { method: "POST", headers: JSON_HEADERS, body: "{}" });
    return { status: r.status, body: (await r.json().catch(() => null)) as SyncBody | null };
  } catch {
    return null;
  }
}

function planOf(j: SyncBody | null | undefined): { plan: MemberPlanKey | null; endsAt: string | null } {
  const endsAt = typeof j?.endsAt === "string" ? j.endsAt : null;
  const plan = j && isMemberPlanKey(j.plan) ? activePlanKey({ plan: j.plan, endsAt }, Date.now()) : null;
  return { plan, endsAt: plan ? endsAt : null };
}

async function readStatus(): Promise<AppleStatus> {
  const found = await askProducts();
  if (!found.ok) return unavailable(found.reason);
  if (found.products.length === 0) return unavailable("no-items");
  const uid = await currentUid();
  if (!uid) return { kind: "login" };
  const s = await fetchSync();
  if (!s) return unavailable("network");
  if (s.status !== 200) return unavailable(`server-${s.status}`);
  if (!s.body?.ready) return unavailable("server-not-ready");
  afterSync(uid, Date.now(), s.body);
  return {
    kind: "ready",
    items: found.products.map((p) => p.productId),
    prices: Object.fromEntries(found.products.map((p) => [p.productId, p.displayPrice])),
    products: found.products,
    ...planOf(s.body),
    active: s.body.active ?? null,
    starterOwned: s.body.starterOwned === true,
  };
}

let loading: { at: number; status: Promise<AppleStatus> } | null = null;
const STATUS_TTL_MS = 60_000;

/** 요금제 화면의 단추들이 같이 쓴다 — 1분 안에는 한 번만 읽는다(force 면 새로) */
export function loadAppleStatus(force = false): Promise<AppleStatus> {
  const now = Date.now();
  if (!loading || force || now - loading.at > STATUS_TTL_MS) {
    loading = {
      at: now,
      status: readStatus().catch((e: unknown) => unavailable(`error (${e instanceof Error ? e.name : "unknown"})`)),
    };
  }
  return loading.status;
}

export type AppleBuyResult =
  | { ok: true; plan: MemberPlanKey | null; endsAt: string | null; /** 반영 확인이 늦다(결제는 적힘) */ late: boolean }
  | { ok: false; cancelled: boolean; pending: boolean; message: string };

/** 사기 결과를 기다리는 가장 긴 시간 — 애플 결제 창은 사용자가 닫을 때까지 떠 있다 */
const PURCHASE_WAIT_MS = 15 * 60_000;

/** 3-2 애플 결제 창을 띄우고(회원 id 를 appAccountToken 으로), 끝나면 반영까지 */
export async function buyOnApple(productId: string): Promise<AppleBuyResult> {
  const fail = (message: string): AppleBuyResult => ({ ok: false, cancelled: false, pending: false, message });
  const ios = getIosBridge();
  if (!ios) return fail("이 앱에서는 결제 창을 열 수 없어요. 앱을 최신 버전으로 업데이트해 주세요.");
  const uid = await currentUid();
  if (!uid) return fail("결제 전에 로그인이 필요해요.");
  const wait = waitNative((d) => d.type === "purchase" && (d.productId === productId || d.productId === undefined), PURCHASE_WAIT_MS);
  ios.postMessage({ type: "purchase", productId, appAccountToken: uid });
  const d = await wait;
  if (!d) return fail("결제 창의 답을 받지 못했어요. 이미 결제했다면 앱을 다시 열면 들어와요.");
  const r = readIosPurchase(d);
  if (r.kind === "cancelled") return { ok: false, cancelled: true, pending: false, message: "" };
  if (r.kind === "pending") {
    return { ok: false, cancelled: false, pending: true, message: "보호자 승인을 기다리고 있어요. 승인되면 자동으로 들어와요." };
  }
  if (r.kind === "error") {
    void loadAppleStatus(true);
    return fail(iosPayErrorMessage(r.code));
  }
  // 앱이 서버에 적었다 — 반영을 맡기고(요금제·몫·크레딧) 화면이 새로 읽게
  markPlayBuyer(uid);
  const s = await refreshApple();
  void loadAppleStatus(true);
  return { ok: true, ...planOf(s?.body), late: !(s && s.status === 200 && s.body?.ready) };
}

export type AppleRestoreResult = { ok: true; count: number } | { ok: false; cancelled: boolean; message: string };

/** 3-3 구입 복원 — 이 애플 계정의 살아 있는 구독·스타트팩을 이 회원 계정에 다시 잇는다 */
export async function restoreOnApple(): Promise<AppleRestoreResult> {
  const ios = getIosBridge();
  if (!ios) return { ok: false, cancelled: false, message: "이 앱에서는 구입 복원을 할 수 없어요. 앱을 최신 버전으로 업데이트해 주세요." };
  const uid = await currentUid();
  if (!uid) return { ok: false, cancelled: false, message: "구입 복원 전에 로그인이 필요해요." };
  const wait = waitNative((d) => d.type === "restore", 5 * 60_000);
  ios.postMessage({ type: "restore", appAccountToken: uid });
  const d = await wait;
  if (!d) return { ok: false, cancelled: false, message: "구입 복원의 답을 받지 못했어요. 잠시 뒤 다시 해 주세요." };
  const r = readIosRestore(d);
  if (r.kind === "cancelled") return { ok: false, cancelled: true, message: "" };
  if (r.kind === "error") return { ok: false, cancelled: false, message: "구입 복원을 끝내지 못했어요. 잠시 뒤 다시 해 주세요." };
  await refreshApple();
  void loadAppleStatus(true);
  return { ok: true, count: r.count };
}

/** 3-6 구독 관리(해지·바꾸기) — 애플 구독 관리 창을 연다 */
export function manageAppleSubscriptions(): boolean {
  const ios = getIosBridge();
  if (!ios) return false;
  ios.postMessage({ type: "manageSubscriptions" });
  return true;
}

const SYNC_KEY = "voice-storybook:apple-sync";
/** 화면을 옮길 때, 마지막으로 맞춘 지 이만큼 지났으면 다시(구글과 같다) */
export const APPLE_SYNC_EVERY_MS = 10 * 60_000;

type LastSync = { uid: string; at: number; until: number | null };
let lastSync: LastSync | null = null;
let inflight: Promise<void> | null = null;

/** sessionStorage 의 "회원id|시각|만료" — 새로 고쳐도 10분 안에는 다시 부르지 않게 */
function storedSync(): LastSync | null {
  try {
    const [uid, at, until] = (window.sessionStorage.getItem(SYNC_KEY) ?? "").split("|");
    const a = Number(at);
    const u = until ? Number(until) : NaN;
    return uid && Number.isFinite(a) ? { uid, at: a, until: Number.isFinite(u) ? u : null } : null;
  } catch {
    return null;
  }
}

function rememberSync(s: LastSync): void {
  lastSync = s;
  try {
    window.sessionStorage.setItem(SYNC_KEY, `${s.uid}|${s.at}|${s.until ?? ""}`);
  } catch {
    /* 저장소가 막힌 브라우저 — 이 창 안에서만 기억한다(위 lastSync) */
  }
}

/** 반영 답을 받은 뒤 — 다음 만료 기억 · '결제 회원' 표시 · 요금제 캐시 비우기 · 화면에 새로 읽으라고 알리기 */
function afterSync(uid: string, now: number, j: SyncBody | null): void {
  const until = j?.active?.expiresAt ? Date.parse(j.active.expiresAt) : NaN;
  rememberSync({ uid, at: now, until: Number.isFinite(until) ? until : null });
  if (j?.active || j?.starterOwned) markPlayBuyer(uid);
  forgetMyPlanKey();
  try {
    window.dispatchEvent(new Event(PLAN_REFRESH_EVENT));
    if (typeof j?.applied === "number" && j.applied > 0) window.dispatchEvent(new Event(CREDITS_CHANGED_EVENT));
  } catch {
    /* 알림을 못 보내도 다음에 화면에 들어올 때 새로 읽는다 */
  }
}

/** 지금 바로 반영(사기·복원 직후·앱의 purchaseUpdated) — 10분 간격과 상관없이 */
async function refreshApple(): Promise<{ status: number; body: SyncBody | null } | null> {
  const uid = await currentUid();
  if (!uid) return null;
  const s = await fetchSync();
  if (s && s.status === 200 && s.body?.ready) afterSync(uid, Date.now(), s.body);
  return s;
}

/**
 * 이 회원의 애플 결제를 서버가 다시 맞춘다(갱신·환불·연간 패스의 새 달 몫) — 앱을 연 뒤 첫 화면, 그 뒤로는
 * 화면을 옮길 때 10분에 한 번, 알던 만료가 지났으면 바로. 로그인 전이면 아무것도 안 한다.
 */
export function syncAppleSoon(now = Date.now()): Promise<void> {
  if (inflight) return inflight;
  inflight = (async () => {
    const uid = await currentUid();
    if (!uid) return;
    const prev = lastSync?.uid === uid ? lastSync : storedSync();
    const known = prev && prev.uid === uid ? prev : null;
    if (known && now - known.at < APPLE_SYNC_EVERY_MS && (known.until === null || now < known.until)) return;
    // 먼저 적어 둔다 — 실패해도 화면을 옮길 때마다 다시 부르지 않게
    rememberSync({ uid, at: now, until: known?.until ?? null });
    const s = await fetchSync();
    if (!s || s.status !== 200 || !s.body?.ready) return;
    afterSync(uid, now, s.body);
  })().finally(() => {
    inflight = null;
  });
  return inflight;
}

/**
 * 앱이 '거래가 적혔다'(purchaseUpdated — 갱신·보호자 승인 끝·환불)고 알리면 곧바로 반영한다.
 * 앱을 켤 때 여러 개가 한꺼번에 와도 한 번만(1.5초 모아서). 아이폰 앱 밖이면 아무것도 안 한다. 돌려주는 함수로 멈춘다.
 */
export function listenAppleUpdates(): () => void {
  if (typeof window === "undefined" || !getIosBridge()) return () => {};
  let timer: ReturnType<typeof setTimeout> | null = null;
  const on = (e: Event) => {
    const d = (e as CustomEvent<unknown>).detail as IosNativeDetail | null;
    if (!d || typeof d !== "object" || d.type !== "purchaseUpdated") return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      void refreshApple().then(() => loadAppleStatus(true));
    }, 1500);
  };
  window.addEventListener(IOS_NATIVE_EVENT, on);
  return () => {
    window.removeEventListener(IOS_NATIVE_EVENT, on);
    if (timer) clearTimeout(timer);
  };
}

// 책장·만들기 화면이 읽기 전에 기다릴 수 있게 등록한다(lib/billing-sync-gate — 구글 동기화와 함께 기다린다)
registerPlaySync(() => syncAppleSoon());
