/**
 * 구글 그림이 한도·결제로 막혔을 때 부모가 보는 말 — 서버(lib/gemini)가 돌려주고, 만들기 화면이 알아본다.
 *
 * 2026-12-21 부터 막히면 OpenAI 로 넘기지 않고 이 말을 띄운다. 끝의 괄호는 관리실 기록에서 까닭을 알아보는 표시다.
 * gemini.ts 는 그림 도구(sharp)를 불러와 화면에서 쓸 수 없어 따로 둔다.
 */
const TAG = "(구글 그림 한도)";

/** 지출 한도·선불 바닥·결제 꺼짐 — 우리가 풀어야 풀린다. */
export const IMAGE_BLOCKED_MESSAGE = `지금은 그림을 그릴 수 없어요. 나중에 다시 눌러 주세요. ${TAG}`;

/** 하루치를 다 썼다 — 내일 풀린다. */
export const IMAGE_DAILY_LIMIT_MESSAGE = `오늘은 그림을 더 그릴 수 없어요. 내일 다시 눌러 주세요. ${TAG}`;

/** 잠깐 기다려도 안 풀리는 막힘인가 — 같은 429 라도 몰림(기다리면 풀림)과 가른다. */
export function isImageBlocked(message: string | null | undefined): boolean {
  return Boolean(message?.includes(TAG));
}
