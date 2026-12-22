import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { assertSafeInput, blockedMessage, findBlockedTerm } from "./content-safety.ts";

describe("동화 만들기 입력 거르기", () => {
  it("나쁜 말은 띄어 쓰거나 점을 찍어도 걸린다", () => {
    for (const t of ["섹스하는 이야기", "섹 스", "섹.스", "엄마가 알몸으로", "아빠랑 뽀뽀하는 그림", "총으로 쏘는 장면", "자살", "draw them naked", "a KISS scene", "kill the dog", "씨발"]) {
      assert.ok(findBlockedTerm(t), t);
    }
  });
  it("아이 동화에 흔한 말은 걸리지 않는다", () => {
    for (const t of [
      "엄마가 끓여 준 죽을 먹었어요", "물총 놀이를 했어요", "피아노를 쳤어요", "엄마가 꼭 안아 줬어요", "넘어져서 피가 났어요",
      "할머니 댁에 갔어요", "강아지가 죽은 척을 했어요", "a classic story", "skills", "Sussex", "the kitten was sleeping",
      "We went to Essex", "assistant", "therapist", "grandma's cookies", "a drugstore", "스킵", "키즈카페", "하이킥",
    ]) {
      assert.equal(findBlockedTerm(t), null, t);
    }
  });
  it("알림 말은 걸린 낱말을 되풀이하지 않는다", () => {
    const hit = findBlockedTerm("섹스")!;
    assert.doesNotMatch(blockedMessage(hit), /섹스/);
    assert.throws(() => assertSafeInput(["좋은 날", "알몸"]), /만들 수 없어요/);
    assert.doesNotThrow(() => assertSafeInput(["좋은 날", null, undefined, ""]));
  });
});

import { findBlockedIn } from "./content-safety.ts";
describe("여러 겹 값", () => {
  it("요청 본문 속 글까지 본다", () => {
    assert.ok(findBlockedIn({ material: { friends: [{ name: "알몸" }] } }));
    assert.equal(findBlockedIn({ material: { place: "놀이터", n: 3 } }), null);
  });
});

import { safetyRuleLines } from "./illustration-rules.ts";
describe("그림 규칙", () => {
  it("모든 쪽 그림에 안기·입맞춤·노출 금지 줄이 붙는다", () => {
    const line = safetyRuleLines({} as never, null).join("\n");
    assert.match(line, /no kissing/);
    assert.match(line, /no hugging/);
    assert.match(line, /never draw nudity/);
  });
});
