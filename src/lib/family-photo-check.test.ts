import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { checkPhoto, PHOTO_CHECK_PROMPT, readPhotoVerdict } from "./family-photo-check.ts";
import { PHOTO_UNSAFE_MESSAGE } from "./family-photo.ts";

const PHOTO = { mimeType: "image/jpeg" as const, data: "AAAA" };

/** fetch·열쇠를 바꿔 끼우고 checkPhoto 를 부른다 — 돈 드는 호출 없음. */
async function run(answer: (init: RequestInit) => Promise<Response>, timeoutMs = 2_000) {
  const saved = { fetch: globalThis.fetch, key: process.env.GEMINI_API_KEY };
  let body = "";
  process.env.GEMINI_API_KEY = "test-key";
  globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
    body = String(init?.body ?? "");
    return answer(init ?? {});
  }) as typeof fetch;
  try {
    return { result: await checkPhoto(PHOTO, { timeoutMs }), body };
  } finally {
    globalThis.fetch = saved.fetch;
    if (saved.key === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = saved.key;
  }
}

const reply = (json: unknown, status = 200) => async () => new Response(JSON.stringify(json), { status });
const said = (text: string, finishReason = "STOP") => reply({ candidates: [{ content: { parts: [{ text }] }, finishReason }] });

describe("readPhotoVerdict — 모델의 한 낱말 답", () => {
  it("OK·UNSUITABLE 을 꾸밈·대소문자와 상관없이 읽고, 둘 다 있으면 막는 쪽", () => {
    assert.equal(readPhotoVerdict("OK"), "ok");
    assert.equal(readPhotoVerdict("ok."), "ok");
    assert.equal(readPhotoVerdict("**UNSUITABLE**"), "unsuitable");
    assert.equal(readPhotoVerdict("Unsuitable"), "unsuitable");
    assert.equal(readPhotoVerdict("UNSUITABLE (not OK)"), "unsuitable");
  });
  it("알아볼 수 없으면 null — 막지 않는다", () => {
    for (const t of ["", "Okay", "I cannot tell", "suitable"]) assert.equal(readPhotoVerdict(t), null, t);
  });
});

describe("PHOTO_CHECK_PROMPT — 부탁 글", () => {
  it("노출·성적인 낱말을 쓰지 않는다 — 아이 사진 옆에 놓이면 구글 안전 검사가 보통 사진까지 막는다", () => {
    assert.ok(!/\bsex\b/i.test(PHOTO_CHECK_PROMPT));
    assert.ok(!/swim|underwear|naked|nude|bare|skin|sleepwear|lingerie|bikini/i.test(PHOTO_CHECK_PROMPT));
  });
  it("또렷이 보일 때만 막고, 팔·어깨·다리가 보이는 평소 옷과 사진 밖은 괜찮다고 적고, 한 낱말로 답하게 한다(2026-12-22 민소매 상반신 오탐)", () => {
    assert.match(PHOTO_CHECK_PROMPT, /UNSUITABLE only if you can clearly see/);
    assert.match(PHOTO_CHECK_PROMPT, /not wearing a top/);
    assert.match(PHOTO_CHECK_PROMPT, /sleeveless tops, T-shirts, shorts and summer dresses/);
    assert.match(PHOTO_CHECK_PROMPT, /pyjamas, school uniforms/);
    assert.match(PHOTO_CHECK_PROMPT, /outside the photo, judge only what can be seen/);
    assert.match(PHOTO_CHECK_PROMPT, /toy weapons are fine/);
    assert.ok(!/alcohol/i.test(PHOTO_CHECK_PROMPT), "술은 묻지 않는다 — 식탁의 술잔까지 막는다");
    assert.match(PHOTO_CHECK_PROMPT, /exactly one word: OK or UNSUITABLE/);
  });
});

describe("checkPhoto — 사진 한 장을 글 모델에 한 번(fetch 는 바꿔 끼운다)", () => {
  it("사진과 부탁 글만 보낸다", async () => {
    const { result, body } = await run(said("OK"));
    assert.equal(result.verdict, "ok");
    const sent = JSON.parse(body);
    assert.equal(sent.contents[0].parts[0].inlineData.data, "AAAA");
    assert.equal(sent.contents[0].parts[1].text, PHOTO_CHECK_PROMPT);
  });
  it("UNSUITABLE 이면 막는다", async () => {
    assert.equal((await run(said("UNSUITABLE"))).result.verdict, "unsuitable");
  });
  it("구글이 부탁을 막거나(blockReason) 안전 때문에 멈추면 사진 탓으로 보고 막는다", async () => {
    assert.equal((await run(reply({ promptFeedback: { blockReason: "SAFETY" } }))).result.verdict, "unsuitable");
    assert.equal((await run(reply({ promptFeedback: { blockReason: "PROHIBITED_CONTENT" } }))).result.verdict, "unsuitable");
    assert.equal((await run(said("", "SAFETY"))).result.verdict, "unsuitable");
    assert.equal((await run(said("", "PROHIBITED_CONTENT"))).result.verdict, "unsuitable");
  });
  it("사진 탓이 아닌 실패(오류·끊김·시간 초과·알아볼 수 없는 답)는 unknown — 막지 않는다", async () => {
    assert.equal((await run(reply({ error: "x" }, 500))).result.verdict, "unknown");
    assert.equal((await run(said("", "MAX_TOKENS"))).result.verdict, "unknown");
    assert.equal((await run(said("maybe"))).result.verdict, "unknown");
    assert.equal(
      (await run(async () => {
        throw new TypeError("fetch failed");
      })).result.verdict,
      "unknown",
    );
    const slow = await run(
      (init) =>
        new Promise<Response>((_, reject) => {
          init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
        }),
      30,
    );
    assert.deepEqual([slow.result.verdict, slow.result.outcome], ["unknown", "timeout"]);
  });
  it("열쇠가 없으면 부르지 않고 unknown", async () => {
    const saved = process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_API_KEY;
    try {
      assert.equal((await checkPhoto(PHOTO, { timeoutMs: 100 })).outcome, "no-key");
    } finally {
      if (saved !== undefined) process.env.GEMINI_API_KEY = saved;
    }
  });
});

describe("PHOTO_UNSAFE_MESSAGE — 부모에게 보이는 말", () => {
  it("무엇이 안 되는지 갈래를 알리고 다른 사진을 고르게 하며, 화면이 쓰는 길이(160자) 안에 '돌려드렸어요'가 붙을 틈이 있다", () => {
    assert.match(PHOTO_UNSAFE_MESSAGE, /쓸 수 없는 사진/);
    assert.match(PHOTO_UNSAFE_MESSAGE, /수영복·속옷/);
    assert.match(PHOTO_UNSAFE_MESSAGE, /다른|평소 옷을 입은 사진으로 골라/);
    assert.ok(PHOTO_UNSAFE_MESSAGE.length <= 120, String(PHOTO_UNSAFE_MESSAGE.length));
  });
});
