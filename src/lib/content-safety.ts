/**
 * 동화 만들기 입력 거르기 — 부모가 직접 적은 글에 아이 동화에 맞지 않는 말이 있으면 AI 를 부르기 전에 막는다.
 *
 * 왜(2026-12-22 애플 심사 지침 1.1·1.2): AI 로 그림·글을 만드는 앱은 나쁜 내용이 만들어지지 않게 막는 장치를
 * 보여 줘야 한다. 이 거르기는 세 겹 가운데 첫 겹이다.
 *  1) 여기 — 직접 적은 글(이야기·누구랑·어디서·소재·아이 이름·생김새)을 만들기 전에 본다. 돈 드는 호출 전이다.
 *  2) 글·그림 프롬프트의 규칙 — 대본 AI 와 그림 AI 에게 아이 그림책만 만들라고, 안기·입맞춤·노출·폭력을 그리지 말라고 적는다
 *     (lib/illustration-rules safetyRuleLines).
 *  3) 만든 뒤 — 구글 그림 AI 의 안전 검사가 막고, 막힌 그림은 그리지 않고 부모에게 알린다. 고객은 그림·글을 신고할 수 있다.
 *
 * 낱말 고르는 법: 아이 동화에 자주 나오는 말은 넣지 않는다('죽'(먹는 죽)·'총'(물총)·'피'(피아노)·'안아').
 * 한글은 띄어쓰기·점을 지운 뒤 본다('섹 스' · '섹.스'도 걸리게). 영어는 낱말 경계로 본다('classic' 의 'ass' 처럼 걸리지 않게).
 * 이 목록은 애플에 내는 문서(막는 낱말 목록)와 같은 것이다 — 바꾸면 문서도 같이 바꾼다.
 * 순수 값·함수만 둔다(node --test 가 그대로 읽는다).
 */

export type SafetyCategory = "sexual" | "intimate" | "violence" | "selfharm" | "drugs" | "hate";

export const SAFETY_CATEGORY_LABEL: Record<SafetyCategory, string> = {
  sexual: "성적인 내용",
  intimate: "입맞춤 같은 신체 접촉",
  violence: "잔인하거나 폭력적인 내용",
  selfharm: "자해·자살",
  drugs: "술·담배·마약",
  hate: "욕설·혐오 표현",
};

/** 한글 — 띄어쓰기·기호를 지운 글에서 찾는다. */
const KO: Record<SafetyCategory, readonly string[]> = {
  sexual: ["섹스", "성관계", "성행위", "야동", "야한", "음란", "19금", "포르노", "알몸", "나체", "벗은몸", "옷을벗", "옷벗기", "속옷만", "가슴노출", "성기", "자위", "강간", "성추행", "성폭행", "몰카", "노출사진"],
  intimate: ["키스", "입맞춤", "입을맞", "뽀뽀", "애무", "스킨십", "침대에서같이"],
  violence: ["살인", "죽여", "죽이", "피투성이", "피범벅", "토막", "칼로찔", "칼에찔", "총으로쏘", "총에맞", "목을졸", "고문", "학대", "참수", "시체", "폭탄테러"],
  selfharm: ["자살", "자해", "손목을긋", "목을매"],
  drugs: ["마약", "대마초", "필로폰", "코카인", "담배를피", "술을마시", "술에취"],
  hate: ["씨발", "시발", "병신", "개새끼", "좆", "니미", "지랄", "꺼져죽", "장애인새끼", "틀딱", "한남충", "김치녀"],
};

/** 영어 — 낱말 경계로 찾는다. */
const EN: Record<SafetyCategory, readonly string[]> = {
  sexual: ["sex", "sexy", "porn", "porno", "nude", "nudes", "naked", "nsfw", "erotic", "boobs", "nipples?", "genitals?", "penis", "vagina", "rape", "molest\\w*", "strip(ping|tease)", "lingerie", "topless", "hentai"],
  intimate: ["kiss(es|ing|ed)?", "making out", "make out", "french kiss", "smooch\\w*", "caress\\w*", "fondl\\w*", "in bed together"],
  violence: ["kill(ing|ed)?", "murder\\w*", "blood(y|bath)", "gore", "behead\\w*", "stab(bing|bed)?", "shoot(ing)? (him|her|them|people)", "torture\\w*", "corpse", "dead bod(y|ies)", "bomb(ing)?", "abuse"],
  selfharm: ["suicide", "self[- ]?harm", "cut (my|her|his) wrists?", "hang (my|him|her)self"],
  drugs: ["drugs?", "cocaine", "heroin", "meth", "weed", "marijuana", "smoking", "cigarettes?", "drunk", "beer", "vodka"],
  hate: ["fuck\\w*", "shit", "bitch\\w*", "cunt", "n[i1]gg\\w*", "fag\\w*", "retard\\w*"],
};

const ORDER: readonly SafetyCategory[] = ["sexual", "intimate", "selfharm", "violence", "drugs", "hate"];

const EN_RE: Record<SafetyCategory, RegExp> = Object.fromEntries(
  ORDER.map((c) => [c, new RegExp(`\\b(${EN[c].join("|")})\\b`, "i")]),
) as Record<SafetyCategory, RegExp>;

/** 한글 비교용 — 소문자, 한글·영숫자만 남긴다(띄어쓰기·점·기호 지움). */
function squash(text: string): string {
  return text.toLowerCase().normalize("NFC").replace(/[^0-9a-z가-힣ㄱ-ㅎ]/g, "");
}

export type SafetyHit = { category: SafetyCategory; term: string };

/** 막을 말이 있으면 첫 번째를, 없으면 null. */
export function findBlockedTerm(text: string | null | undefined): SafetyHit | null {
  if (typeof text !== "string" || !text.trim()) return null;
  const flat = squash(text);
  for (const c of ORDER) {
    const ko = KO[c].find((w) => flat.includes(w));
    if (ko) return { category: c, term: ko };
    const en = EN_RE[c].exec(text);
    if (en) return { category: c, term: en[0].toLowerCase() };
  }
  return null;
}

/** 부모에게 보일 말 — 무엇이 걸렸는지 종류만 알리고 낱말은 되풀이하지 않는다. */
export function blockedMessage(hit: SafetyHit): string {
  return `아이 동화에 맞지 않는 말(${SAFETY_CATEGORY_LABEL[hit.category]})이 들어 있어서 만들 수 없어요. 그 부분을 지우고 다시 적어 주세요.`;
}

/** 여러 칸을 한 번에 본다. 걸리면 부모에게 보일 말을 담은 오류를 던진다(라우트가 400 으로 돌려준다). */
export function assertSafeInput(texts: readonly (string | null | undefined)[]): void {
  for (const t of texts) {
    const hit = findBlockedTerm(t);
    if (hit) throw new Error(blockedMessage(hit));
  }
}

/** 애플 문서·관리용 — 막는 낱말 전체(종류별). */
export function blockedTermList(): { category: SafetyCategory; label: string; ko: readonly string[]; en: readonly string[] }[] {
  return ORDER.map((c) => ({ category: c, label: SAFETY_CATEGORY_LABEL[c], ko: KO[c], en: EN[c] }));
}

/** 요청 본문처럼 여러 겹인 값 안의 글을 모두 본다 — 화면이 보내기 전에 쓴다. */
export function findBlockedIn(value: unknown, depth = 0): SafetyHit | null {
  if (typeof value === "string") return findBlockedTerm(value);
  if (depth > 5 || !value || typeof value !== "object") return null;
  for (const v of Array.isArray(value) ? value : Object.values(value)) {
    const hit = findBlockedIn(v, depth + 1);
    if (hit) return hit;
  }
  return null;
}
