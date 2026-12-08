/**
 * 숨은 아이디 로그인 문 — 로그인 화면 맨 위 동그란 캐릭터 그림을 빠르게 5번 누르면 아이디·비밀번호 칸이 열린다.
 *
 * 왜(2026-12-08): 구글 플레이 정책 위반 '앱 콘텐츠가 페이월로 제한됨'. 심사 계정(구글 계정)은 만든 뒤 한 번도
 * 로그인되지 않았다 — 심사자는 다른 나라의 새 기기라 구글이 본인 확인 코드를 묻고, 심사자는 그 코드를 받을 수 없다.
 * 플레이 안내: 심사용 로그인 정보는 언제·어디서나 그대로 다시 쓸 수 있어야 하고 2단계 인증 없이 들어갈 수 있어야 한다.
 * 그래서 심사자는 아이디 계정으로 들어온다(플레이 콘솔 '로그인 세부정보'에 누르는 법과 아이디를 적는다).
 *
 * 손님 화면엔 구글 로그인만 둔다(사장님 2026-11-13 "고객이 저게 뭐야 할 것 같아서") — 그래서 보이지 않는 문이다.
 * 관리실 아이디(fe·yogico)도 앱 안에서는 주소창이 없어 /admin 으로 못 갔는데, 이 문으로 앱에서 바로 들어올 수 있다.
 * 새 아이디 가입은 여전히 받지 않는다(이 문은 로그인만).
 *
 * 상대 경로·type 가져오기만 쓴다 — 테스트 러너(node --test)가 @/ 별칭을 못 읽는다.
 */

/** 몇 번 눌러야 열리나 */
export const SECRET_TAPS = 5;
/** 누르는 사이가 이보다 길면 처음부터 다시 센다(ms) — 천천히 눌러도 열리게 넉넉히 */
export const SECRET_TAP_GAP_MS = 1500;

export type TapState = { n: number; at: number };
export const NO_TAPS: TapState = { n: 0, at: 0 };

/** 한 번 눌렀을 때의 다음 상태 — 사이가 길면 1부터 다시 */
export function nextTap(prev: TapState, now: number): TapState {
  const n = prev.n > 0 && now - prev.at >= 0 && now - prev.at <= SECRET_TAP_GAP_MS ? prev.n + 1 : 1;
  return { n, at: now };
}

/** 이번 누름으로 문이 열리나 */
export function opensSecretDoor(s: TapState): boolean {
  return s.n >= SECRET_TAPS;
}
