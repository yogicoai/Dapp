import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { X509Certificate } from "node:crypto";

import {
  APPLE_ROOT_CA_G3_PEM,
  APPLE_ROOT_CA_G3_SHA256,
  AppleJwsError,
  peekJwsPayload,
  verifyAppleJws,
} from "./apple-jws.ts";
import { b64url, der, makeFakeAppleChain, type FakeAppleChain, type JwsOptions } from "./apple-jws.fixture.ts";

/*
 * 가짜 애플 인증서 사슬(뿌리 → 중간 → 잎)을 openssl 로 그때그때 만들어 시험한다(apple-jws.fixture) — 키를 저장소에 두지 않는다.
 * openssl 이 없으면(드묾) 건너뛴다.
 */
let chain: FakeAppleChain | null = null;

before(() => {
  chain = makeFakeAppleChain();
});

after(() => {
  chain?.cleanup();
});

function makeJws(payload: Record<string, unknown>, o: JwsOptions = {}) {
  if (!chain) throw new Error("no chain");
  return chain.makeJws(payload, o);
}

function codeOf(fn: () => unknown): string {
  try {
    fn();
  } catch (e) {
    if (e instanceof AppleJwsError) return e.code;
    throw e;
  }
  return "ok";
}

const TX = {
  transactionId: "2000000812345678",
  originalTransactionId: "2000000812345678",
  bundleId: "kr.yogico.voicestory",
  productId: "family_pass",
  environment: "Sandbox",
  appAccountToken: "0a1b2c3d-1111-4222-8333-444455556666",
};

describe("애플 서명 확인(JWS) — 꾸민 결제로 이용권을 받지 못하게(2026-12-14)", () => {
  it("박아 둔 뿌리 인증서는 애플 Root CA - G3 그대로(지문)", () => {
    const c = new X509Certificate(APPLE_ROOT_CA_G3_PEM);
    assert.equal(c.fingerprint256, APPLE_ROOT_CA_G3_SHA256);
    assert.match(c.subject, /Apple Root CA - G3/);
  });

  it("바른 사슬·서명이면 내용을 돌려준다", (t) => {
    if (!chain) return t.skip("openssl 없음");
    const jws = makeJws({ ...TX, signedDate: Date.now() });
    const p = verifyAppleJws(jws, { roots: [chain.root] });
    assert.equal(p.transactionId, TX.transactionId);
    assert.equal(p.appAccountToken, TX.appAccountToken);
  });

  it("애플 뿌리가 아니면 거절 — 기본값은 애플 Root CA - G3 만 믿는다", (t) => {
    if (!chain) return t.skip("openssl 없음");
    assert.equal(codeOf(() => verifyAppleJws(makeJws({ ...TX, signedDate: Date.now() }))), "root");
  });

  it("내용을 바꾸면 서명이 안 맞는다", (t) => {
    if (!chain) return t.skip("openssl 없음");
    const [h, , s] = makeJws({ ...TX, signedDate: Date.now() }).split(".");
    const forged = `${h}.${b64url(JSON.stringify({ ...TX, productId: "family_pass_yearly", signedDate: Date.now() }))}.${s}`;
    assert.equal(codeOf(() => verifyAppleJws(forged, { roots: [chain!.root] })), "signature");
  });

  it("다른 키로 서명했으면 거절", (t) => {
    if (!chain) return t.skip("openssl 없음");
    const jws = makeJws({ ...TX, signedDate: Date.now() }, { key: chain.bareLeafKey });
    assert.equal(codeOf(() => verifyAppleJws(jws, { roots: [chain!.root] })), "signature");
  });

  it("잎 인증서에 애플 표시(OID)가 없으면 거절", (t) => {
    if (!chain) return t.skip("openssl 없음");
    const jws = makeJws({ ...TX, signedDate: Date.now() }, { leaf: chain.bareLeaf, key: chain.bareLeafKey });
    assert.equal(codeOf(() => verifyAppleJws(jws, { roots: [chain!.root] })), "oid");
  });

  it("사슬 순서가 틀리거나 장수가 다르면 거절", (t) => {
    if (!chain) return t.skip("openssl 없음");
    const swapped = makeJws({ ...TX, signedDate: Date.now() }, { x5c: [der(chain.mid), der(chain.leaf), der(chain.root)] });
    assert.equal(codeOf(() => verifyAppleJws(swapped, { roots: [chain!.root] })), "chain");
    const two = makeJws({ ...TX, signedDate: Date.now() }, { x5c: [der(chain.leaf), der(chain.root)] });
    assert.equal(codeOf(() => verifyAppleJws(two, { roots: [chain!.root] })), "chain");
  });

  it("서명한 날이 인증서 기간 밖이면 거절", (t) => {
    if (!chain) return t.skip("openssl 없음");
    const jws = makeJws({ ...TX, signedDate: Date.UTC(2100, 0, 1) });
    assert.equal(codeOf(() => verifyAppleJws(jws, { roots: [chain!.root] })), "expired");
  });

  it("alg 가 ES256 이 아니거나 모양이 틀리면 거절", (t) => {
    if (!chain) return t.skip("openssl 없음");
    assert.equal(codeOf(() => verifyAppleJws(makeJws(TX, { alg: "none" }), { roots: [chain!.root] })), "alg");
    assert.equal(codeOf(() => verifyAppleJws("a.b", { roots: [chain!.root] })), "format");
    assert.equal(codeOf(() => verifyAppleJws(42)), "format");
    assert.equal(codeOf(() => verifyAppleJws("x".repeat(30_000))), "format");
  });

  it("peekJwsPayload 는 서명 없이 내용만 — 로컬 시험(Xcode) 거래를 알아볼 때만", (t) => {
    if (!chain) return t.skip("openssl 없음");
    assert.equal(peekJwsPayload(makeJws({ ...TX, environment: "Xcode" }))?.environment, "Xcode");
    assert.equal(peekJwsPayload("nope"), null);
  });
});
