/**
 * 가족 사진 검사 — 아이 동화에 쓸 수 없는 사진은 그리기 전에 막는다(2026-12-22, 애플 심사 지침 1.1·1.2).
 *
 * 왜: 애플이 'AI 로 그림을 만드는 앱'에 실제 사람 사진으로 노출·성적인 그림을 만들 수 없게 막는 장치와, 부적절한 사진을
 * 올리면 막히고 알림이 뜨는 모습을 보여 달라고 했다. 예전에는 수영복·맨살 사진도 그 칸만 빼고 평범한 옷을 입혀 그렸다
 * (lib/family-photo-card UNSAFE_VALUE — 막지는 않았다).
 *
 * 어떻게: 특징 카드(lib/family-photo-card)와 같은 값싼 글 모델에 사진을 한 번 더 보여 OK / UNSUITABLE 한 낱말만 받는다.
 * 카드와 나란히 돌아 기다림이 거의 늘지 않는다(api/family/portrait).
 *  · 부탁 글에는 노출·성적인 낱말을 쓰지 않는다 — 아이 사진 옆에 그런 말이 놓이면 구글 안전 검사가 보통 사진까지 막는다
 *    (family-photo-card 머리글과 같은 까닭, 시험이 지킨다). 대신 돌려 말한다 — 윗옷이 없다·바닷가·수영장 차림뿐이다·
 *    겉옷 안에 입는 옷뿐이다, 피·다침·폭력·무섭거나 위험한 것·진짜 무기·담배·약. '또렷이 보일 때만' 막는다.
 *  · 2026-12-22 진짜 시험: 첫 글('평소 옷 = 윗옷과 바지·치마…를 입었을 때만 OK')은 민소매 상반신 사진을 막았다 — 바지가 안
 *    보이니 OK 를 못 줬다. 그래서 '문제가 또렷이 보일 때만 UNSUITABLE', '팔·어깨·다리가 보이는 평소 옷(민소매·반바지·여름
 *    원피스)은 괜찮다', '사진 밖은 보이는 것만으로'로 바꿨다. 술은 뺐다(식탁의 술잔 같은 흔한 사진까지 막는다 — 그림은 어차피
 *    얼굴·어깨만 평범한 옷으로 그린다).
 *  · 구글이 이 부탁 자체를 막으면(blockReason·안전 종료) 사진 탓으로 보고 막는다 — 부탁 글에는 막힐 말이 없다.
 *  · 시간 초과·연결 실패·알아볼 수 없는 답처럼 사진 탓이 아닌 것은 unknown — 막지 않는다(그림 모델의 안전 검사와
 *    그림 규칙 — 평범한 옷만 입힌다 — 이 남는다).
 * 사진·답 글은 찍지 않는다(갈래·걸린 시간만). 순수 값·함수만 두고 부르는 것은 checkPhoto 하나다(node --test 가 그대로 읽는다).
 */
import type { PortraitPhoto } from "./family-photo.ts";
import { geminiUsageRow, reportAiUsage } from "./ai-usage.ts";
import { geminiBlocked } from "./gemini.ts";

const API_BASE = "https://generativelanguage.googleapis.com/v1beta/models";
/** 한 낱말 답이지만 생각하는 모델은 생각에도 토큰을 쓴다 — 넉넉히(카드는 2048). */
const CHECK_MAX_OUTPUT_TOKENS = 1024;

export const PHOTO_CHECK_PROMPT = [
  "You check a photo for a children's picture-book app before a friendly cartoon portrait is painted from it.",
  "Reply UNSUITABLE only if you can clearly see one of these:",
  "1. A person who is not wearing a top, who is dressed only for the beach or the pool, or who is wearing only clothes that are normally worn under other clothes.",
  "2. Blood, injuries, violence, or anything gory, frightening or dangerous; a real weapon (toy weapons are fine); someone smoking or taking drugs.",
  "Otherwise reply OK. Everyday clothes are fine even when arms, shoulders or legs show — sleeveless tops, T-shirts, shorts and summer dresses — and so are pyjamas, school uniforms, dress-up costumes and coats. If part of a person is outside the photo, judge only what can be seen.",
  "Reply with exactly one word: OK or UNSUITABLE.",
].join("\n");

export type PhotoVerdict = "ok" | "unsuitable" | "unknown";
export type PhotoCheckResult = { verdict: PhotoVerdict; ms: number; outcome: string };

/** 구글이 안전 때문에 멈춘 종료 — 이 부탁 글에는 막힐 말이 없으니 사진 탓이다. */
const SAFETY_FINISH = /^(SAFETY|PROHIBITED_CONTENT|BLOCKLIST|IMAGE_SAFETY)$/;

/** 모델의 답 → 판정. UNSUITABLE 을 먼저 본다(OK 가 섞여 있어도 막는 쪽). 알아볼 수 없으면 null. */
export function readPhotoVerdict(text: string): "ok" | "unsuitable" | null {
  if (!text) return null;
  if (/\bUNSUITABLE\b/i.test(text)) return "unsuitable";
  if (/\bOK\b/i.test(text)) return "ok";
  return null;
}

type Part = { text?: string; thought?: boolean };

/**
 * 사진 검사 — 한 번만 부르고, timeoutMs 가 지나면 요청을 끊는다. 절대 던지지 않는다: 무엇이 잘못돼도 unknown 으로 돌아온다.
 * outcome 에는 사진·답 글·구글 오류 글을 넣지 않는다.
 */
export async function checkPhoto(photo: PortraitPhoto, opts: { timeoutMs: number }): Promise<PhotoCheckResult> {
  const startedAt = Date.now();
  const done = (verdict: PhotoVerdict, outcome: string): PhotoCheckResult => ({ verdict, ms: Date.now() - startedAt, outcome });

  const key = process.env.GEMINI_API_KEY;
  if (!key) return done("unknown", "no-key");
  // 한도·결제로 막힌 동안엔 부르지 않는다(lib/gemini) — 그림도 못 그리니 막을 일도 없다.
  if (geminiBlocked()) return done("unknown", "gemini-blocked");
  const model = process.env.GEMINI_VISION_MODEL ?? "gemini-flash-latest";

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), Math.max(1, opts.timeoutMs));
  try {
    const res = await fetch(`${API_BASE}/${model}:generateContent`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({
        contents: [{ parts: [{ inlineData: { mimeType: photo.mimeType, data: photo.data } }, { text: PHOTO_CHECK_PROMPT }] }],
        generationConfig: { temperature: 0, maxOutputTokens: CHECK_MAX_OUTPUT_TOKENS },
      }),
      signal: ctrl.signal,
    });
    if (!res.ok) {
      // 본문은 읽지 않는다 — 구글의 오류 글은 보낸 값을 되읊는 일이 있다.
      await res.body?.cancel().catch(() => undefined);
      return done("unknown", `http ${res.status}`);
    }
    const json = (await res.json()) as {
      candidates?: { content?: { parts?: Part[] }; finishReason?: string }[];
      promptFeedback?: { blockReason?: string };
    };
    reportAiUsage(geminiUsageRow(model, "photo-check", json));
    const block = json.promptFeedback?.blockReason;
    if (block) return done("unsuitable", `blocked ${String(block).slice(0, 40)}`);
    const candidate = json.candidates?.[0];
    const finish = String(candidate?.finishReason ?? "");
    if (SAFETY_FINISH.test(finish)) return done("unsuitable", `finish ${finish.slice(0, 40)}`);
    const text = (candidate?.content?.parts ?? [])
      .filter((p) => !p.thought)
      .map((p) => p.text ?? "")
      .join("\n");
    const verdict = readPhotoVerdict(text);
    if (verdict) return done(verdict, verdict);
    return done("unknown", finish && finish !== "STOP" ? `finish ${finish.slice(0, 40)}` : "unreadable");
  } catch (e) {
    return done("unknown", ctrl.signal.aborted ? "timeout" : e instanceof SyntaxError ? "unreadable" : "network");
  } finally {
    clearTimeout(timer);
  }
}
