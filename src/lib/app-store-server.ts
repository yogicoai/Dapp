/**
 * 애플 결제를 적고 반영하는 순서(서버 전용) — 경로 api/billing/apple/{verify,notifications,sync} 가 부른다.
 *
 *   ① 적기(recordAppleTransaction · recordAppleNotification) — 로그인 없이. 아이폰 앱이 산 거래(애플 서명 JWS)를
 *      바로 보내거나(docs/ios-bridge.md 3-5) 애플 서버 알림이 오면, 애플 서명을 확인하고 app_store_record 로 적기만 한다.
 *      답의 finish 가 true 여야 앱이 거래를 끝낸다(transaction.finish) — 못 적었으면 false(앱·애플이 다음에 다시 준다).
 *   ② 반영(syncAppStore) — 회원의 화면이 그 회원 로그인으로 부른다. 적힌 거래의 서명을 다시 확인하고
 *      app_store_apply_* 가 그 회원에게만 요금제·이번 달 몫·스타트팩·크레딧·결제 기록을 맞춘다(구글과 같은 셈).
 *   서버 열쇠가 새어도 ① 로는 이용권이 나가지 않고, ② 는 부른 회원에게만 준다. 꾸민 거래는 서명 확인에서 걸린다.
 *
 * 앱은 HTTP 200 일 때만 답을 읽는다(3-5) — 앱에 주는 답은 늘 200 이고 finish 로 가른다.
 * 애플 서버 알림은 200 이 아니면 애플이 다시 보낸다 — notificationStatus 가 finish 를 HTTP 코드로 바꾼다.
 *
 * 서비스 키는 쓰지 않는다. JWS·열쇠는 로그·응답에 남기지 않는다.
 * 시험: app-store-server.test.ts(가짜 DB·가짜 애플 인증서). 상대 경로만 쓴다(node --test).
 */
import { APPLE_NOTIFICATION_MAX, AppleJwsError, peekJwsPayload, verifyAppleJws } from "./apple-jws.ts";
import { APP_STORE_BUNDLE_ID, isEntitled, readAppleTransaction, uuidOrNull, type AppleTransaction } from "./app-store.ts";
import { googlePlayProduct as storeProduct } from "./google-play-products.ts";
import { passSlice } from "./google-play.ts";
import { creditPackAt, type BillingDb, type BillingTerms } from "./google-play-server.ts";

export type AppStoreDeps = {
  /** DB 함수에 내는 서버 열쇠(구글과 같은 lib/google-play billingServerKey) */
  key: string;
  /** 관리실 요금제 값 — 반영할 때만 읽는다 */
  terms: () => Promise<BillingTerms>;
  now: () => number;
  /** 믿는 애플 뿌리 인증서(PEM) — 시험만 바꾼다 */
  roots?: readonly string[];
};

/**
 * 적기 실패·건너뜀 까닭(앱이 웹에 그대로 넘긴다 — 화면 문구는 lib/ios-bridge).
 * invalid 서명·모양이 틀림 · xcode 로컬 시험 거래 · bundle 다른 앱 · product 모르는 상품 ·
 * other-owner 다른 회원 계정의 구입 · not-ready SQL·열쇠 준비 전 · db 그 밖의 DB 오류
 */
export type RecordCode = "invalid" | "xcode" | "bundle" | "product" | "other-owner" | "not-ready" | "db";

/** 앱(또는 애플 알림)에 돌려줄 답 — 앱은 finish 가 true 일 때만 거래를 끝낸다 */
export type RecordAnswer = {
  ok: boolean;
  finish: boolean;
  code?: RecordCode;
  productId?: string;
};

const NOT_READY_CODES = new Set(["42501", "PGRST202", "42883", "PGRST205"]);

function answer(ok: boolean, finish: boolean, code?: RecordCode, productId?: string): RecordAnswer {
  return { ok, finish, ...(code ? { code } : {}), ...(productId ? { productId } : {}) };
}

/** 애플 서버 알림에 줄 HTTP 코드 — 적었거나 일부러 버린 것은 200, 아니면 애플이 다시 보내게 */
export function notificationStatus(a: RecordAnswer): number {
  if (a.finish) return 200;
  if (a.code === "invalid") return 400;
  if (a.code === "not-ready") return 503;
  return 500;
}

const iso = (n: number | null) => (n === null ? null : new Date(n).toISOString());

/** 서명 확인 → 우리 앱의 거래. 실패하면 RecordAnswer(앱에 돌려줄 답) */
function verifiedTransaction(jws: unknown, deps: AppStoreDeps): AppleTransaction | RecordAnswer {
  const peek = peekJwsPayload(jws);
  if (!peek) return answer(false, false, "invalid");
  // 로컬 .storekit 시험 거래는 Mac 이 서명해 애플 서명 확인을 늘 못 넘는다 — 반영하지 않고 끝내게 한다
  if (peek.environment === "Xcode" || peek.environment === "LocalTesting") return answer(false, true, "xcode");
  let payload: Record<string, unknown>;
  try {
    payload = verifyAppleJws(jws, { roots: deps.roots, now: deps.now() });
  } catch (e) {
    console.error("[app-store] 서명 확인 실패", e instanceof AppleJwsError ? e.code : e instanceof Error ? e.name : "");
    // 끝내지 않는다 — 우리 쪽 잘못(뿌리 인증서 등)이면 고친 뒤 앱·애플이 다시 준다
    return answer(false, false, "invalid");
  }
  const t = readAppleTransaction(payload);
  if (!t) return answer(false, false, "invalid");
  if (t.bundleId !== APP_STORE_BUNDLE_ID) return answer(false, true, "bundle");
  if (t.environment !== "Production" && t.environment !== "Sandbox") return answer(false, true, "xcode");
  // 아직 모르는 상품(서버보다 먼저 App Store Connect 에 등록) — 끝내지 않고 서버를 고친 뒤 다시 받는다
  if (!storeProduct(t.productId)) return answer(false, false, "product");
  return t;
}

/**
 * ① 앱이 보낸 거래 하나를 적는다(로그인 없이).
 * appAccountToken(본문) = 앱이 같이 보낸 지금 회원 id — 거래 안의 회원이 없거나 지워졌을 때만 주인이 된다(SQL p_hint).
 */
export async function recordAppleTransaction(
  db: BillingDb,
  input: { jws: unknown; appAccountToken?: unknown },
  deps: AppStoreDeps,
): Promise<RecordAnswer> {
  const t = verifiedTransaction(input.jws, deps);
  if ("finish" in t) return t;
  const { data, error } = await db.rpc("app_store_record", {
    p_key: deps.key,
    p_owner: t.appAccountToken,
    p_hint: uuidOrNull(input.appAccountToken),
    p_transaction_id: t.transactionId,
    p_original_transaction_id: t.originalTransactionId,
    p_product: t.productId,
    p_environment: t.environment,
    p_purchased_at: iso(t.purchaseDate),
    p_expires_at: iso(t.expiresDate),
    p_revoked_at: iso(t.revocationDate),
    p_jws: input.jws,
  });
  if (error) {
    console.error("[app-store] 적기 실패", error.code ?? "", (error.message ?? "").slice(0, 120));
    return answer(false, false, NOT_READY_CODES.has(error.code ?? "") ? "not-ready" : "db");
  }
  const r = (data ?? {}) as { other_owner?: unknown };
  // 적었으니 끝낸다. 다른 회원 계정의 구입이면 ok:false 로 알린다(웹이 '다른 계정에서 쓰고 있어요')
  if (r.other_owner === true) return answer(false, true, "other-owner", t.productId);
  return answer(true, true, undefined, t.productId);
}

/**
 * ① 애플 서버 알림(App Store Server Notifications V2) — { signedPayload } 를 확인하고, 안에 든 거래를 적는다.
 * 갱신·환불·해지가 앱을 열지 않아도 여기로 온다(반영은 회원이 화면을 열 때 ②).
 */
export async function recordAppleNotification(db: BillingDb, signedPayload: unknown, deps: AppStoreDeps): Promise<RecordAnswer> {
  let payload: Record<string, unknown>;
  try {
    payload = verifyAppleJws(signedPayload, { roots: deps.roots, now: deps.now(), maxLength: APPLE_NOTIFICATION_MAX });
  } catch (e) {
    console.error("[app-store] 알림 서명 확인 실패", e instanceof AppleJwsError ? e.code : "");
    return answer(false, false, "invalid");
  }
  const data = payload.data && typeof payload.data === "object" ? (payload.data as Record<string, unknown>) : null;
  // 시험 알림(TEST)·요약 알림처럼 거래가 없는 알림은 받기만 한다
  if (!data || typeof data.signedTransactionInfo !== "string") return answer(true, true);
  if (data.bundleId !== APP_STORE_BUNDLE_ID) return answer(false, true, "bundle");
  return recordAppleTransaction(db, { jws: data.signedTransactionInfo }, deps);
}

/* ─────────────────────────── ② 반영(동기화) ─────────────────────────── */

/** app_store_my_transactions 한 줄 */
export type AppStoreRow = {
  transaction_id: string;
  original_transaction_id: string;
  product_id: string;
  environment: string;
  purchased_at: string;
  expires_at: string | null;
  revoked_at: string | null;
  applied: boolean;
  granted: boolean;
  checked_at: string | null;
  created_at: string;
  jws: string;
};

/** 살아 있는 구독을 다시 맞추는 간격 — 연간 패스의 달마다 몫을 채우려고 */
export const APPLE_SYNC_STALE_MS = 30 * 60_000;
/** 한 번 동기화에 반영하는 최대 수 */
export const APPLE_SYNC_MAX_APPLIES = 10;
/** 애플 만료 뒤 요금제를 더 열어 두는 여유(SQL 의 3일과 같다) — 이 여유가 끝나면 '끝'을 한 번 적는다 */
export const APPLE_GRACE_MS = 3 * 24 * 3600_000;

export type SyncJob = { row: AppStoreRow; latest: boolean };

const time = (v: string | null) => (v ? Date.parse(v) : NaN);

/**
 * 반영할 일 — 단품은 아직 안 한 것. 구독은 원거래마다: 지난 갱신 가운데 안 한 것(결제 기록만) → 가장 늦게 끝나는 거래
 * (안 했거나 · 살아 있고 30분 지났거나(연간 패스의 새 달 몫) · 여유까지 끝났는데 그 뒤로 안 맞췄으면 '끝'을 적으러).
 * 안 한 것이 먼저 오게 줄 세운다.
 */
export function planAppleSync(rows: readonly AppStoreRow[], now: number): SyncJob[] {
  const jobs: SyncJob[] = [];
  const lines = new Map<string, AppStoreRow[]>();
  for (const r of rows) {
    const p = storeProduct(r.product_id);
    if (!p) continue;
    if (p.kind === "subscription") {
      const list = lines.get(r.original_transaction_id) ?? [];
      list.push(r);
      lines.set(r.original_transaction_id, list);
    } else if (!r.applied) {
      jobs.push({ row: r, latest: false });
    }
  }
  for (const list of lines.values()) {
    const sorted = [...list].sort((a, b) => time(a.purchased_at) - time(b.purchased_at));
    let latest = sorted[0];
    for (const r of sorted) {
      if ((time(r.expires_at) || 0) >= (time(latest.expires_at) || 0)) latest = r;
    }
    for (const r of sorted) if (r !== latest && !r.applied) jobs.push({ row: r, latest: false });
    const exp = time(latest.expires_at);
    const checked = time(latest.checked_at);
    const live = latest.revoked_at === null && Number.isFinite(exp) && exp > now;
    const stale = !Number.isFinite(checked) || now - checked >= APPLE_SYNC_STALE_MS;
    const graceOver =
      latest.revoked_at === null &&
      Number.isFinite(exp) &&
      now > exp + APPLE_GRACE_MS &&
      (!Number.isFinite(checked) || checked < exp + APPLE_GRACE_MS);
    if (!latest.applied || (live && stale) || graceOver) jobs.push({ row: latest, latest: true });
  }
  // 안 한 것 먼저(같은 원거래 안에서는 지난 갱신 → 마지막 거래 순서를 지킨다)
  return jobs
    .map((j, i) => ({ j, i }))
    .sort((a, b) => Number(a.j.row.applied) - Number(b.j.row.applied) || a.i - b.i)
    .map((x) => x.j);
}

export type AppleSyncSummary = {
  /** 살아 있는 구독(가장 늦게 끝나는 것) — 화면이 '이용 중 · 구독 관리'를 보인다 */
  active: { productId: string; expiresAt: string } | null;
  /** 스타트팩을 산 적이 있나(한 번만 사는 상품) */
  starterOwned: boolean;
};

export function summarizeApple(rows: readonly AppStoreRow[], now: number): AppleSyncSummary {
  let active: AppleSyncSummary["active"] = null;
  for (const r of rows) {
    if (storeProduct(r.product_id)?.kind !== "subscription" || r.revoked_at || !r.expires_at) continue;
    if (time(r.expires_at) <= now) continue;
    if (!active || time(r.expires_at) > time(active.expiresAt)) active = { productId: r.product_id, expiresAt: r.expires_at };
  }
  const starterOwned = rows.some((r) => r.product_id === "starter_pack" && r.granted && !r.revoked_at);
  return { active, starterOwned };
}

function rowsOf(data: unknown): AppStoreRow[] {
  if (!Array.isArray(data)) return [];
  return data.filter(
    (r): r is AppStoreRow =>
      !!r &&
      typeof r === "object" &&
      typeof (r as AppStoreRow).transaction_id === "string" &&
      typeof (r as AppStoreRow).original_transaction_id === "string" &&
      typeof (r as AppStoreRow).product_id === "string" &&
      typeof (r as AppStoreRow).jws === "string",
  );
}

const clamp = (n: number, lo: number, hi: number) => (Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n))) : lo);

export type ApplyOutcome = "applied" | "skipped" | "not-ready" | "error";

/** 반영 하나 — 적힌 JWS 의 서명을 다시 확인하고, 적힌 줄과 내용이 같을 때만 */
export async function applyAppleJob(db: BillingDb, job: SyncJob, deps: AppStoreDeps, now: number): Promise<ApplyOutcome> {
  const { row } = job;
  let payload: Record<string, unknown>;
  try {
    payload = verifyAppleJws(row.jws, { roots: deps.roots, now });
  } catch (e) {
    console.error("[app-store] 적힌 거래 서명 확인 실패", e instanceof AppleJwsError ? e.code : "");
    return "skipped";
  }
  const t = readAppleTransaction(payload);
  if (
    !t ||
    t.bundleId !== APP_STORE_BUNDLE_ID ||
    (t.environment !== "Production" && t.environment !== "Sandbox") ||
    t.transactionId !== row.transaction_id ||
    t.originalTransactionId !== row.original_transaction_id ||
    t.productId !== row.product_id
  ) {
    console.error("[app-store] 적힌 거래와 서명 내용이 달라요");
    return "skipped";
  }
  const product = storeProduct(t.productId);
  if (!product) return "skipped";
  const test = t.environment !== "Production";
  // 알림이 나중에 적은 취소 시각도 본다(앱이 가진 JWS 는 취소 전 것일 수 있다)
  const revoked = t.revocationDate !== null || row.revoked_at !== null;
  const terms = await deps.terms();

  let fn: string;
  let args: Record<string, unknown>;
  if (product.kind === "subscription" && product.plan) {
    const plan = product.plan;
    const entitled = job.latest && !revoked && isEntitled(t, now);
    const slice =
      entitled && t.expiresDate
        ? passSlice({
            plan,
            expiresAt: new Date(t.expiresDate).toISOString(),
            orderId: `AS-${t.transactionId}`,
            token: t.originalTransactionId,
            now,
          })
        : null;
    fn = "app_store_apply_subscription";
    args = {
      p_key: deps.key,
      p_original_transaction_id: t.originalTransactionId,
      p_transaction_id: t.transactionId,
      p_product: t.productId,
      p_latest: job.latest,
      p_entitled: entitled,
      p_expires_at: iso(t.expiresDate),
      p_revoked: revoked,
      p_test: test,
      p_amount: clamp(t.priceWon ?? terms[plan].priceWon, 0, 1_000_000),
      p_slice_ref: slice?.ref ?? null,
      p_slice_start: slice?.start ?? null,
      p_slice_end: slice?.end ?? null,
      p_books: clamp(terms[plan].booksPerMonth, 0, 20),
      p_draws: clamp(terms[plan].drawTokensPerMonth, 0, 20),
      p_draws_first: clamp(terms[plan].drawTokensFirstMonth, 0, 20),
    };
  } else if (product.kind === "starter") {
    fn = "app_store_apply_product";
    args = {
      p_key: deps.key,
      p_transaction_id: t.transactionId,
      p_product: t.productId,
      p_revoked: revoked,
      p_test: test,
      p_amount: clamp(t.priceWon ?? terms.starter.priceWon, 0, 1_000_000),
      p_books: clamp(terms.starter.books, 0, 10),
      p_draws: clamp(terms.starter.familyCharacters, 0, 10),
    };
  } else if (product.kind === "credit" && product.creditPackIndex !== undefined) {
    const pack = creditPackAt(terms.creditPacks, product.creditPackIndex);
    if (!pack) return "skipped";
    fn = "app_store_apply_credits";
    args = {
      p_key: deps.key,
      p_transaction_id: t.transactionId,
      p_product: t.productId,
      p_revoked: revoked,
      p_test: test,
      p_amount: clamp(t.priceWon ?? pack.priceWon * t.quantity, 0, 10_000_000),
      p_credits: clamp(pack.credits * t.quantity, 1, 1_000_000),
    };
  } else {
    return "skipped";
  }
  const { data, error } = await db.rpc(fn, args);
  if (error) {
    console.error("[app-store] 반영 실패", fn, error.code ?? "", (error.message ?? "").slice(0, 120));
    return NOT_READY_CODES.has(error.code ?? "") ? "not-ready" : "error";
  }
  const r = (data ?? {}) as { ok?: unknown };
  return r.ok === false ? "skipped" : "applied";
}

export type AppleSyncResult = ({ ok: true; applied: number } & AppleSyncSummary) | { ok: false; code: "not-ready" | "db" };

/** ② 이 회원의 애플 거래를 반영한다 — 회원 로그인 그대로의 db 로 부른다 */
export async function syncAppStore(db: BillingDb, deps: AppStoreDeps): Promise<AppleSyncResult> {
  const read = () => db.rpc("app_store_my_transactions", { p_key: deps.key });
  const first = await read();
  if (first.error) {
    console.error("[app-store] 거래 읽기 실패", first.error.code ?? "");
    return { ok: false, code: NOT_READY_CODES.has(first.error.code ?? "") ? "not-ready" : "db" };
  }
  let rows = rowsOf(first.data);
  const now = deps.now();
  let applied = 0;
  for (const job of planAppleSync(rows, now).slice(0, APPLE_SYNC_MAX_APPLIES)) {
    const out = await applyAppleJob(db, job, deps, now);
    if (out === "not-ready") return { ok: false, code: "not-ready" };
    if (out === "applied") applied += 1;
  }
  if (applied > 0) {
    const again = await read();
    if (!again.error) rows = rowsOf(again.data);
  }
  return { ok: true, applied, ...summarizeApple(rows, deps.now()) };
}
