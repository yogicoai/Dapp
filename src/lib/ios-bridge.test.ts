import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  IOS_BRIDGE_NAME,
  IOS_LOGIN_CALLBACK,
  IOS_NATIVE_EVENT,
  getIosBridge,
  parseIosLoginCallback,
} from "./ios-bridge.ts";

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
