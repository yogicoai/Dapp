/**
 * 애플 결제 서버 순서 시험(2026-12-14) — 가짜 애플 인증서(apple-jws.fixture)로 서명한 거래와 가짜 DB 로 돌린다.
 *  · 적기(앱·애플 알림): 서명이 맞을 때만 적고, 답의 finish 로 앱이 거래를 끝낼지 가른다(앱은 200 만 읽는다).
 *  · 반영(동기화): 적힌 JWS 를 다시 확인하고, 구독·스타트팩·크레딧마다 맞는 DB 함수를 맞는 값으로 부른다.
 */
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";

import { makeFakeAppleChain, type FakeAppleChain } from "./apple-jws.fixture.ts";
import { isEntitled, readAppleTransaction, uuidOrNull } from "./app-store.ts";
import {
  APPLE_GRACE_MS,
  APPLE_SYNC_STALE_MS,
  notificationStatus,
  planAppleSync,
  recordAppleNotification,
  recordAppleTransaction,
  summarizeApple,
  syncAppStore,
  type AppStoreDeps,
  type AppStoreRow,
} from "./app-store-server.ts";
import type { BillingDb, BillingTerms } from "./google-play-server.ts";

let chain: FakeAppleChain | null = null;
before(() => {
  chain = makeFakeAppleChain();
});
after(() => {
  chain?.cleanup();
});

const NOW = Date.UTC(2026, 11, 14, 9, 0, 0);
/**
 * 서명한 날(signedDate)은 진짜 지금 — 인증서 유효 기간은 서명한 날로 본다(apple-jws ④). 가짜 인증서는 시험을 돌릴 때
 * 만들어져 그때부터 유효하므로, 고정한 NOW 를 쓰면 그 시각이 지난 뒤에는 '아직 유효하지 않은 인증서'가 된다(12-14 18시 사고).
 */
const signedNow = () => Date.now();
const DAY = 24 * 3600_000;
const MEMBER = "0a1b2c3d-1111-4222-8333-444455556666";
const OTHER = "9f8e7d6c-5555-4666-8777-888899990000";

const TERMS: BillingTerms = {
  monthly: { priceWon: 9900, booksPerMonth: 4, drawTokensPerMonth: 2, drawTokensFirstMonth: 4 },
  yearly: { priceWon: 99000, booksPerMonth: 4, drawTokensPerMonth: 2, drawTokensFirstMonth: 6 },
  starter: { priceWon: 4900, books: 1, familyCharacters: 1 },
  creditPacks: [
    { priceWon: 4900, credits: 50 },
    { priceWon: 9900, credits: 105 },
    { priceWon: 19900, credits: 220 },
  ],
};

function tx(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    transactionId: "2000000812345678",
    originalTransactionId: "2000000812345678",
    bundleId: "kr.yogico.voicestory",
    productId: "credit_pack_1",
    environment: "Sandbox",
    purchaseDate: NOW - 60_000,
    signedDate: signedNow(),
    appAccountToken: MEMBER,
    quantity: 1,
    price: 4900000,
    currency: "KRW",
    ...over,
  };
}

type Reply = { data?: unknown; error?: { code?: string; message?: string } | null };
function fakeDb(reply: (fn: string, args: Record<string, unknown>) => Reply = () => ({ data: { ok: true } })) {
  const calls: { fn: string; args: Record<string, unknown> }[] = [];
  const db: BillingDb = {
    rpc(fn, args) {
      calls.push({ fn, args });
      const r = reply(fn, args);
      return Promise.resolve({ data: r.data ?? null, error: r.error ?? null });
    },
  };
  return { db, calls };
}

function deps(): AppStoreDeps {
  return { key: "server-key", now: () => NOW, roots: chain ? [chain.root] : [], terms: async () => TERMS };
}

function row(jws: string, over: Partial<AppStoreRow> = {}): AppStoreRow {
  return {
    transaction_id: "2000000812345678",
    original_transaction_id: "2000000812345678",
    product_id: "credit_pack_1",
    environment: "Sandbox",
    purchased_at: new Date(NOW - 60_000).toISOString(),
    expires_at: null,
    revoked_at: null,
    applied: false,
    granted: false,
    checked_at: null,
    created_at: new Date(NOW - 50_000).toISOString(),
    jws,
    ...over,
  };
}

describe("거래 읽기(app-store)", () => {
  it("애플 값 → 우리 거래: 원화는 1000으로 나누고, 회원 id 는 소문자", () => {
    const t = readAppleTransaction(tx({ appAccountToken: MEMBER.toUpperCase(), expiresDate: NOW + DAY }));
    assert.ok(t);
    assert.equal(t.priceWon, 4900);
    assert.equal(t.appAccountToken, MEMBER);
    assert.equal(t.expiresDate, NOW + DAY);
    assert.equal(t.quantity, 1);
  });
  it("꼭 있어야 할 값이 없거나 모양이 틀리면 null", () => {
    assert.equal(readAppleTransaction(tx({ transactionId: "abc" })), null);
    assert.equal(readAppleTransaction(tx({ originalTransactionId: 5 })), null);
    assert.equal(readAppleTransaction(tx({ purchaseDate: "어제" })), null);
    assert.equal(readAppleTransaction(tx({ currency: "USD" }))?.priceWon, null);
  });
  it("uuidOrNull · isEntitled", () => {
    assert.equal(uuidOrNull("not-a-uuid"), null);
    assert.equal(uuidOrNull(MEMBER.toUpperCase()), MEMBER);
    assert.equal(isEntitled({ expiresDate: NOW + 1, revocationDate: null }, NOW), true);
    assert.equal(isEntitled({ expiresDate: NOW - 1, revocationDate: null }, NOW), false);
    assert.equal(isEntitled({ expiresDate: null, revocationDate: NOW }, NOW), false);
  });
});

describe("① 적기 — 앱이 보낸 거래(로그인 없이)", () => {
  it("서명이 맞으면 적고 finish:true — 주인은 거래 안의 회원, 본문 회원 id 는 p_hint 로", async (t) => {
    if (!chain) return t.skip("openssl 없음");
    const jws = chain.makeJws(tx());
    const { db, calls } = fakeDb(() => ({ data: { ok: true, linked: true, other_owner: false } }));
    const a = await recordAppleTransaction(db, { jws, appAccountToken: MEMBER.toUpperCase() }, deps());
    assert.deepEqual(a, { ok: true, finish: true, productId: "credit_pack_1" });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].fn, "app_store_record");
    const args = calls[0].args;
    assert.equal(args.p_key, "server-key");
    assert.equal(args.p_owner, MEMBER);
    assert.equal(args.p_hint, MEMBER);
    assert.equal(args.p_environment, "Sandbox");
    assert.equal(args.p_jws, jws);
    assert.equal(args.p_expires_at, null);
    assert.equal(args.p_purchased_at, new Date(NOW - 60_000).toISOString());
  });

  it("다른 회원 계정의 구입이면 적되 ok:false · code other-owner(앱은 끝낸다)", async (t) => {
    if (!chain) return t.skip("openssl 없음");
    const { db } = fakeDb(() => ({ data: { ok: true, linked: true, other_owner: true } }));
    const a = await recordAppleTransaction(db, { jws: chain.makeJws(tx()), appAccountToken: OTHER }, deps());
    assert.deepEqual(a, { ok: false, finish: true, code: "other-owner", productId: "credit_pack_1" });
  });

  it("로컬 시험(Xcode) 거래는 적지 않고 끝내게 한다", async (t) => {
    if (!chain) return t.skip("openssl 없음");
    const { db, calls } = fakeDb();
    const a = await recordAppleTransaction(db, { jws: chain.makeJws(tx({ environment: "Xcode" })) }, deps());
    assert.deepEqual(a, { ok: false, finish: true, code: "xcode" });
    assert.equal(calls.length, 0);
  });

  it("서명이 틀리거나 모양이 아니면 적지 않고 끝내지도 않는다(다음에 다시)", async (t) => {
    if (!chain) return t.skip("openssl 없음");
    const { db, calls } = fakeDb();
    assert.deepEqual(await recordAppleTransaction(db, { jws: "garbage" }, deps()), { ok: false, finish: false, code: "invalid" });
    // 애플 뿌리가 아닌 사슬(기본값은 애플 Root CA - G3 만 믿는다)
    const real = { ...deps(), roots: undefined };
    assert.equal((await recordAppleTransaction(db, { jws: chain.makeJws(tx()) }, real)).code, "invalid");
    // 다른 키로 서명
    const forged = chain.makeJws(tx(), { key: chain.bareLeafKey });
    assert.equal((await recordAppleTransaction(db, { jws: forged }, deps())).finish, false);
    assert.equal(calls.length, 0);
  });

  it("다른 앱 거래는 버리고(끝냄), 모르는 상품은 끝내지 않는다(서버를 고친 뒤 다시)", async (t) => {
    if (!chain) return t.skip("openssl 없음");
    const { db, calls } = fakeDb();
    assert.deepEqual(await recordAppleTransaction(db, { jws: chain.makeJws(tx({ bundleId: "com.other.app" })) }, deps()), {
      ok: false,
      finish: true,
      code: "bundle",
    });
    assert.deepEqual(await recordAppleTransaction(db, { jws: chain.makeJws(tx({ productId: "gold_coins" })) }, deps()), {
      ok: false,
      finish: false,
      code: "product",
    });
    assert.equal(calls.length, 0);
  });

  it("DB 가 준비 전이거나 실패하면 끝내지 않는다", async (t) => {
    if (!chain) return t.skip("openssl 없음");
    const jws = chain.makeJws(tx());
    const notReady = fakeDb(() => ({ error: { code: "PGRST202", message: "no function" } }));
    assert.deepEqual(await recordAppleTransaction(notReady.db, { jws }, deps()), { ok: false, finish: false, code: "not-ready" });
    const broken = fakeDb(() => ({ error: { code: "23505", message: "dup" } }));
    assert.deepEqual(await recordAppleTransaction(broken.db, { jws }, deps()), { ok: false, finish: false, code: "db" });
  });

  it("애플 알림 HTTP 코드 — 끝낸 것은 200, 아니면 애플이 다시 보내게", () => {
    assert.equal(notificationStatus({ ok: true, finish: true }), 200);
    assert.equal(notificationStatus({ ok: false, finish: true, code: "bundle" }), 200);
    assert.equal(notificationStatus({ ok: false, finish: false, code: "invalid" }), 400);
    assert.equal(notificationStatus({ ok: false, finish: false, code: "not-ready" }), 503);
    assert.equal(notificationStatus({ ok: false, finish: false, code: "db" }), 500);
  });
});

describe("① 적기 — 애플 서버 알림(V2)", () => {
  it("알림 서명 → 안의 거래 서명까지 확인하고 적는다 — 2만 자가 넘는 알림도 받는다", async (t) => {
    if (!chain) return t.skip("openssl 없음");
    const inner = chain.makeJws(tx({ productId: "family_pass", expiresDate: NOW + 30 * DAY, appAccountToken: undefined }));
    const signedPayload = chain.makeJws({
      notificationType: "DID_RENEW",
      signedDate: signedNow(),
      data: { bundleId: "kr.yogico.voicestory", environment: "Sandbox", signedTransactionInfo: inner, signedRenewalInfo: "x".repeat(25_000) },
    });
    assert.ok(signedPayload.length > 20_000);
    const { db, calls } = fakeDb(() => ({ data: { ok: true, linked: true, other_owner: false } }));
    const a = await recordAppleNotification(db, signedPayload, deps());
    assert.equal(a.ok, true);
    assert.equal(a.finish, true);
    assert.equal(calls[0].fn, "app_store_record");
    assert.equal(calls[0].args.p_owner, null, "거래 안에 회원 id 가 없으면 원거래로 잇는다(SQL)");
    assert.equal(calls[0].args.p_hint, null);
    assert.equal(calls[0].args.p_expires_at, new Date(NOW + 30 * DAY).toISOString());
  });

  it("시험 알림(TEST)은 받기만, 서명이 틀린 알림은 400", async (t) => {
    if (!chain) return t.skip("openssl 없음");
    const { db, calls } = fakeDb();
    const test = chain.makeJws({ notificationType: "TEST", signedDate: signedNow(), data: { bundleId: "kr.yogico.voicestory" } });
    assert.deepEqual(await recordAppleNotification(db, test, deps()), { ok: true, finish: true });
    const bad = await recordAppleNotification(db, chain.makeJws({ signedDate: signedNow() }, { key: chain.bareLeafKey }), deps());
    assert.equal(notificationStatus(bad), 400);
    assert.equal(calls.length, 0);
  });
});

describe("② 반영할 일 고르기(planAppleSync)", () => {
  const sub = (id: string, over: Partial<AppStoreRow>): AppStoreRow =>
    row("jws", {
      transaction_id: id,
      original_transaction_id: "1000",
      product_id: "family_pass",
      expires_at: new Date(NOW + 10 * DAY).toISOString(),
      ...over,
    });

  it("단품은 안 한 것만, 구독은 지난 갱신(결제 기록만) → 마지막 거래 순서, 안 한 것이 먼저", () => {
    const rows = [
      row("j", { transaction_id: "1", applied: true }),
      row("j", { transaction_id: "2", product_id: "starter_pack" }),
      sub("10", { purchased_at: new Date(NOW - 40 * DAY).toISOString(), expires_at: new Date(NOW - 10 * DAY).toISOString() }),
      sub("11", { purchased_at: new Date(NOW - 10 * DAY).toISOString() }),
    ];
    const jobs = planAppleSync(rows, NOW).map((j) => `${j.row.transaction_id}:${j.latest}`);
    assert.deepEqual(jobs, ["2:false", "10:false", "11:true"]);
  });

  it("살아 있는 구독은 30분마다 다시(연간 패스의 새 달 몫), 그 안에는 건너뛴다", () => {
    const fresh = sub("11", { applied: true, checked_at: new Date(NOW - 5 * 60_000).toISOString() });
    assert.equal(planAppleSync([fresh], NOW).length, 0);
    const stale = sub("11", { applied: true, checked_at: new Date(NOW - APPLE_SYNC_STALE_MS - 1).toISOString() });
    assert.deepEqual(planAppleSync([stale], NOW).map((j) => j.latest), [true]);
  });

  it("끝난 구독은 여유(3일)가 지난 뒤 한 번만 '끝'을 적으러", () => {
    const exp = NOW - APPLE_GRACE_MS - 60_000;
    const ended = sub("11", { applied: true, expires_at: new Date(exp).toISOString(), checked_at: new Date(exp - DAY).toISOString() });
    assert.equal(planAppleSync([ended], NOW).length, 1);
    const done = { ...ended, checked_at: new Date(NOW - 60_000).toISOString() };
    assert.equal(planAppleSync([done], NOW).length, 0);
    const inGrace = sub("11", { applied: true, expires_at: new Date(NOW - DAY).toISOString(), checked_at: new Date(NOW - 2 * DAY).toISOString() });
    assert.equal(planAppleSync([inGrace], NOW).length, 0, "여유 안에는 건드리지 않는다(갱신이 늦게 올 수 있다)");
  });

  it("요약 — 가장 늦게 끝나는 살아 있는 구독, 스타트팩은 받은 것만", () => {
    const s = summarizeApple(
      [
        sub("10", { expires_at: new Date(NOW + 5 * DAY).toISOString() }),
        sub("12", { product_id: "family_pass_yearly", expires_at: new Date(NOW + 300 * DAY).toISOString() }),
        sub("13", { expires_at: new Date(NOW + 400 * DAY).toISOString(), revoked_at: new Date(NOW).toISOString() }),
        row("j", { transaction_id: "2", product_id: "starter_pack", granted: true }),
      ],
      NOW,
    );
    assert.equal(s.active?.productId, "family_pass_yearly");
    assert.equal(s.starterOwned, true);
    assert.equal(summarizeApple([row("j", { product_id: "starter_pack", granted: false })], NOW).starterOwned, false);
  });
});

describe("② 반영(syncAppStore) — 적힌 서명을 다시 확인하고 맞는 함수로", () => {
  it("크레딧 묶음 — 관리실 묶음의 크레딧 수, 샌드박스는 시험 결제", async (t) => {
    if (!chain) return t.skip("openssl 없음");
    const jws = chain.makeJws(tx());
    let read = 0;
    const { db, calls } = fakeDb((fn) => {
      if (fn === "app_store_my_transactions") return { data: read++ === 0 ? [row(jws)] : [row(jws, { applied: true, granted: true })] };
      return { data: { ok: true, granted: true } };
    });
    const r = await syncAppStore(db, deps());
    assert.deepEqual(r, { ok: true, applied: 1, active: null, starterOwned: false });
    const apply = calls.find((c) => c.fn === "app_store_apply_credits");
    assert.ok(apply);
    assert.equal(apply.args.p_credits, 50);
    assert.equal(apply.args.p_amount, 4900);
    assert.equal(apply.args.p_test, true);
    assert.equal(apply.args.p_revoked, false);
    assert.equal(calls.filter((c) => c.fn === "app_store_my_transactions").length, 2, "반영한 뒤 다시 읽는다");
  });

  it("가족 패스 — 이번 달 몫 열쇠(AS-거래번호#달)와 관리실 권수", async (t) => {
    if (!chain) return t.skip("openssl 없음");
    const jws = chain.makeJws(tx({ productId: "family_pass", expiresDate: NOW + 20 * DAY, price: 9900000 }));
    const r0 = row(jws, { product_id: "family_pass", expires_at: new Date(NOW + 20 * DAY).toISOString() });
    const { db, calls } = fakeDb((fn) => (fn === "app_store_my_transactions" ? { data: [r0] } : { data: { ok: true } }));
    const r = await syncAppStore(db, deps());
    assert.equal(r.ok, true);
    const apply = calls.find((c) => c.fn === "app_store_apply_subscription");
    assert.ok(apply);
    assert.equal(apply.args.p_latest, true);
    assert.equal(apply.args.p_entitled, true);
    assert.equal(apply.args.p_slice_ref, "AS-2000000812345678#0");
    assert.equal(apply.args.p_books, 4);
    assert.equal(apply.args.p_draws_first, 4);
    assert.equal(apply.args.p_amount, 9900);
  });

  it("적힌 서명이 꾸며졌거나 적힌 줄과 다르면 반영하지 않는다", async (t) => {
    if (!chain) return t.skip("openssl 없음");
    const forged = chain.makeJws(tx(), { key: chain.bareLeafKey });
    const other = chain.makeJws(tx({ transactionId: "2000000899999999" }));
    const { db, calls } = fakeDb((fn) =>
      fn === "app_store_my_transactions" ? { data: [row(forged), row(other, { transaction_id: "2000000811111111" })] } : { data: { ok: true } },
    );
    const r = await syncAppStore(db, deps());
    assert.equal(r.ok && r.applied, 0);
    assert.equal(calls.filter((c) => c.fn.startsWith("app_store_apply")).length, 0);
  });

  it("SQL 준비 전이면 not-ready", async () => {
    const { db } = fakeDb(() => ({ error: { code: "PGRST202" } }));
    assert.deepEqual(await syncAppStore(db, deps()), { ok: false, code: "not-ready" });
  });
});
