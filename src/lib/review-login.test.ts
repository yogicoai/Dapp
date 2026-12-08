import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { NO_TAPS, SECRET_TAP_GAP_MS, SECRET_TAPS, nextTap, opensSecretDoor, type TapState } from "./review-login.ts";

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");

function tapAt(times: number[]): TapState {
  return times.reduce((s, t) => nextTap(s, t), NO_TAPS);
}

describe("숨은 아이디 로그인 문(심사용)", () => {
  it("빠르게 5번 누르면 열린다", () => {
    assert.equal(SECRET_TAPS, 5);
    const s = tapAt([1000, 1300, 1600, 1900, 2200]);
    assert.equal(s.n, 5);
    assert.ok(opensSecretDoor(s));
  });

  it("4번까지는 안 열린다", () => {
    assert.ok(!opensSecretDoor(tapAt([1000, 1300, 1600, 1900])));
  });

  it("누르는 사이가 길면 처음부터 다시 센다", () => {
    const s = tapAt([1000, 1300, 1600, 1900, 1900 + SECRET_TAP_GAP_MS + 1]);
    assert.equal(s.n, 1);
    assert.ok(!opensSecretDoor(s));
  });

  it("사이가 딱 한도면 이어서 센다(천천히 눌러도 열린다)", () => {
    const g = SECRET_TAP_GAP_MS;
    assert.ok(opensSecretDoor(tapAt([10_000, 10_000 + g, 10_000 + 2 * g, 10_000 + 3 * g, 10_000 + 4 * g])));
  });

  it("시계가 뒤로 가면 1부터", () => {
    assert.equal(nextTap({ n: 3, at: 5000 }, 4000).n, 1);
  });

  it("로그인 화면 — 캐릭터 그림이 문이고, 구글이 켜져 있어도 문을 열면 아이디 칸이 보인다", () => {
    const src = read("../app/login/page.tsx");
    assert.ok(src.includes("onClick={tapMascot}"), "캐릭터 그림에 누르기가 안 붙었다");
    assert.ok(src.includes("const idOpen = !isGoogleLoginEnabled() || secretOpen;"));
    assert.ok(src.includes("{idOpen && ("), "아이디 칸이 idOpen 을 안 본다");
    // 손님 화면엔 여전히 구글만 — 새 아이디 가입 칸은 없다
    assert.ok(!src.includes("signUp("), "로그인 화면에 아이디 가입이 생겼다");
  });
});
