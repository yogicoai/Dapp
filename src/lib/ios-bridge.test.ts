import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

import {
  IOS_BRIDGE_NAME,
  IOS_LOGIN_CALLBACK,
  IOS_NATIVE_EVENT,
  getIosBridge,
  iosPayErrorMessage,
  makeAppleNonce,
  parseIosLoginCallback,
  readIosProducts,
  readIosPurchase,
  readIosRestore,
} from "./ios-bridge.ts";

describe("아이폰 앱 애플 로그인 — 심사 지침 4.8(2026-12-14)", () => {
  it("nonce: 앱에는 SHA-256 16진수, Supabase 에는 원래 값 — 둘이 맞아야 Supabase 가 받아 준다", async () => {
    const a = await makeAppleNonce();
    assert.match(a.raw, /^[0-9a-f]{64}$/);
    assert.match(a.hashed, /^[0-9a-f]{64}$/);
    assert.equal(a.hashed, createHash("sha256").update(a.raw).digest("hex"));
    const b = await makeAppleNonce();
    assert.notEqual(a.raw, b.raw, "매번 새 값");
  });

  it("문서 2절과 웹 연결 — 아이폰 앱에서만 단추, 토큰은 signInWithIdToken 으로", () => {
    const doc = readFileSync(new URL("../../docs/ios-bridge.md", import.meta.url), "utf8");
    for (const s of ["appleLogin", "idToken", "authorizationCode", "request.nonce", "kr.yogico.voicestory"]) assert.ok(doc.includes(s), s);
    const auth = readFileSync(new URL("./auth.ts", import.meta.url), "utf8");
    assert.ok(auth.includes('ios.postMessage({ type: "appleLogin", nonce: hashed });'));
    assert.ok(auth.includes('signInWithIdToken({ provider: "apple", token: o.idToken, nonce: o.rawNonce })'));
    const login = readFileSync(new URL("../app/login/page.tsx", import.meta.url), "utf8");
    assert.ok(login.includes("{inIosApp && ("), "애플 단추는 아이폰 앱에서만");
    assert.ok(login.includes("Apple로 계속하기"));
    assert.ok(login.lastIndexOf("Apple로 계속하기") < login.lastIndexOf("구글로 시작하기"), "애플 단추가 구글 단추보다 위(단추 글자는 마지막에 나온다)");
    assert.ok(login.includes('if (d.type === "appleLogin") {'));
  });
});

describe("아이폰 앱 다리 — 구글 로그인은 iOS 로그인 창으로(2026-12-14)", () => {
  it("약속한 이름 — 앱(Xcode)·docs/ios-bridge.md 와 같아야 한다", () => {
    assert.equal(IOS_BRIDGE_NAME, "familitale");
    assert.equal(IOS_LOGIN_CALLBACK, "kr.yogico.voicestory://login");
    assert.equal(IOS_NATIVE_EVENT, "familitale-native");
    const doc = readFileSync(new URL("../../docs/ios-bridge.md", import.meta.url), "utf8");
    for (const s of [IOS_BRIDGE_NAME, IOS_LOGIN_CALLBACK, IOS_NATIVE_EVENT, "googleLogin", "cancelled"]) {
      assert.ok(doc.includes(s), `문서에 ${s}`);
    }
  });

  it("다리가 있을 때만 — 웹·안드로이드는 null", () => {
    const sent: unknown[] = [];
    const w = { webkit: { messageHandlers: { familitale: { postMessage: (m: unknown) => sent.push(m) } } } };
    const b = getIosBridge(w);
    assert.ok(b);
    b.postMessage({ type: "googleLogin", url: "x" });
    assert.equal(sent.length, 1);
    assert.equal(getIosBridge({}), null);
    assert.equal(getIosBridge(undefined), null);
    assert.equal(getIosBridge({ webkit: { messageHandlers: {} } }), null);
    assert.equal(getIosBridge({ webkit: { messageHandlers: { familitale: {} } } }), null);
  });

  it("돌아온 주소에서 로그인 값 꺼내기 — Supabase 는 # 뒤에 붙인다", () => {
    assert.deepEqual(
      parseIosLoginCallback("kr.yogico.voicestory://login#access_token=AAA&expires_in=3600&refresh_token=RRR&token_type=bearer"),
      { kind: "session", accessToken: "AAA", refreshToken: "RRR" },
    );
    assert.deepEqual(parseIosLoginCallback("kr.yogico.voicestory://login/#access_token=A&refresh_token=R"), {
      kind: "session",
      accessToken: "A",
      refreshToken: "R",
    });
  });

  it("실패 — 구글·Supabase 가 보낸 오류는 오류로", () => {
    assert.deepEqual(parseIosLoginCallback("kr.yogico.voicestory://login?error=access_denied&error_description=User+denied"), {
      kind: "error",
      message: "User denied",
    });
    assert.deepEqual(parseIosLoginCallback("kr.yogico.voicestory://login#error=server_error"), { kind: "error", message: "server_error" });
  });

  it("우리 앱 주소가 아니거나 값이 모자라면 받지 않는다", () => {
    for (const u of [
      "https://www.familitale.com/login#access_token=A&refresh_token=R",
      "kr.yogico.voicestory://login-evil#access_token=A&refresh_token=R",
      "kr.yogico.voicestory://other#access_token=A&refresh_token=R",
      "kr.yogico.voicestory://login#access_token=A",
      "kr.yogico.voicestory://login",
      42,
      null,
    ]) {
      assert.deepEqual(parseIosLoginCallback(u), { kind: "invalid" }, String(u));
    }
  });

  it("웹 쪽 연결 — 다리가 있으면 구글 로그인 주소를 앱에 넘기고, 로그인 화면이 앱 이벤트를 듣는다", () => {
    const auth = readFileSync(new URL("./auth.ts", import.meta.url), "utf8");
    assert.ok(auth.includes("const ios = getIosBridge();"));
    assert.ok(auth.includes("redirectTo: IOS_LOGIN_CALLBACK, skipBrowserRedirect: true"));
    assert.ok(auth.includes('ios.postMessage({ type: "googleLogin", url: data.url });'));
    const login = readFileSync(new URL("../app/login/page.tsx", import.meta.url), "utf8");
    assert.ok(login.includes("window.addEventListener(IOS_NATIVE_EVENT, onNative);"));
    assert.ok(login.includes("finishIosGoogleLogin("));
  });
});

describe("아이폰 앱 다리 3절 애플 결제 — 앱이 보낸 답 읽기(2026-12-14)", () => {
  it("상품 값: displayPrice 를 그대로 쓰고, 모양이 틀린 줄은 버린다", () => {
    const r = readIosProducts({
      type: "products",
      products: [
        { productId: "family_pass", displayName: "가족 패스", displayPrice: "₩9,900", price: "9900", kind: "autoRenewable", period: "P1M" },
        { productId: "family_pass_yearly", displayName: "가족 패스 (연간)", displayPrice: " ₩99,000 ", kind: "autoRenewable", period: "P1Y" },
        { productId: "starter_pack", displayName: "스타트팩", displayPrice: "₩4,900", kind: "nonConsumable", period: null },
        { productId: "credit_pack_2", displayPrice: "₩3,300", period: "1 month" },
        { productId: "", displayPrice: "₩1" },
        { productId: "credit_pack_1" },
        { productId: 7, displayPrice: "₩1" },
        null,
        "x",
      ],
      missing: ["credit_pack_3", 7],
    });
    assert.ok(r.ok);
    assert.deepEqual(
      r.products.map((p) => [p.productId, p.displayPrice, p.period]),
      [
        ["family_pass", "₩9,900", "P1M"],
        ["family_pass_yearly", "₩99,000", "P1Y"],
        ["starter_pack", "₩4,900", null],
        ["credit_pack_2", "₩3,300", null],
      ],
    );
    assert.equal(r.products[0].displayName, "가족 패스");
    assert.equal(r.products[0].kind, "autoRenewable");
    assert.deepEqual(r.missing, ["credit_pack_3"]);
  });

  it("상품 값 오류 — 앱이 보낸 오류는 짧게, 목록이 없으면 오류", () => {
    assert.deepEqual(readIosProducts({ type: "products", error: "  network\n down " }), { ok: false, error: "network down" });
    assert.deepEqual(readIosProducts({ type: "products", error: "" }), { ok: false, error: "error" });
    assert.deepEqual(readIosProducts({ type: "products" }), { ok: false, error: "no products" });
    assert.deepEqual(readIosProducts({ type: "products", products: [] }), { ok: true, products: [], missing: [] });
  });

  it("사기 결과 — ok(서버까지 적힘) · cancelled · pending(보호자 승인) · error(까닭)", () => {
    assert.deepEqual(readIosPurchase({ type: "purchase", productId: "family_pass", ok: true }), { kind: "ok", productId: "family_pass" });
    assert.deepEqual(readIosPurchase({ type: "purchase", productId: "starter_pack", cancelled: true }), {
      kind: "cancelled",
      productId: "starter_pack",
    });
    assert.deepEqual(readIosPurchase({ type: "purchase", pending: true }), { kind: "pending", productId: null });
    assert.deepEqual(readIosPurchase({ type: "purchase", productId: "family_pass", error: "other-owner" }), {
      kind: "error",
      productId: "family_pass",
      code: "other-owner",
    });
    // ok 가 문자열 "true" 같은 꾸민 값이면 성공으로 보지 않는다
    assert.deepEqual(readIosPurchase({ type: "purchase", ok: "true" }), { kind: "error", productId: null, code: "unknown" });
  });

  it("구입 복원 결과 — count 는 0 이상 정수로", () => {
    assert.deepEqual(readIosRestore({ type: "restore", ok: true, count: 2 }), { kind: "ok", count: 2 });
    assert.deepEqual(readIosRestore({ type: "restore", ok: true, count: 2.7 }), { kind: "ok", count: 2 });
    assert.deepEqual(readIosRestore({ type: "restore", ok: true, count: -1 }), { kind: "ok", count: 0 });
    assert.deepEqual(readIosRestore({ type: "restore", ok: true }), { kind: "ok", count: 0 });
    assert.deepEqual(readIosRestore({ type: "restore", cancelled: true }), { kind: "cancelled" });
    assert.deepEqual(readIosRestore({ type: "restore", error: "server" }), { kind: "error", code: "server" });
  });

  it("실패 문구 — 서버 쪽 실패(앱이 다음에 다시 보냄)는 '결제는 됐어요', 다른 회원 계정은 따로", () => {
    for (const code of ["server", "invalid", "not-ready", "db", "product", "bundle", "unverified"]) {
      assert.match(iosPayErrorMessage(code), /^결제는 됐어요/, code);
    }
    assert.match(iosPayErrorMessage("other-owner"), /다른 회원 계정/);
    assert.match(iosPayErrorMessage("그 밖의 까닭"), /^결제를 끝내지 못했어요/);
  });

  it("문서 3절과 같은 이름 — 앱(StoreBridge.swift)이 이 이름으로 주고받는다", () => {
    const doc = readFileSync(new URL("../../docs/ios-bridge.md", import.meta.url), "utf8");
    for (const s of ["products", "purchase", "restore", "manageSubscriptions", "purchaseUpdated", "appAccountToken", "displayPrice", "/api/billing/apple/verify", "finish"]) {
      assert.ok(doc.includes(s), `문서에 ${s}`);
    }
  });
});
