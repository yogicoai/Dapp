# 아이폰(iOS) 앱 작업 인계서

윈도우 PC의 Claude가 Mac의 Claude에게 넘기는 문서입니다(2026-12-14). Mac에서는 이 파일을 먼저 읽고 시작합니다.
사장님(이 프로젝트 주인)은 Mac을 처음 씁니다. Xcode 화면 조작이 필요하면 한 단계씩, 클릭할 위치까지 한국어로 안내해 주세요.

## 꼭 지킬 것

- 사장님께 쓰는 글은 진행 알림, 표까지 **전부 한국어**로 씁니다. 쉬운 말로 씁니다.
- 커밋, 푸시는 사장님이 하라고 할 때만 합니다. `main`에 푸시하면 Vercel이 바로 운영(www.familitale.com)에 올립니다.
- 커밋 메시지 끝: `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`
- `.env*`, 서명 키, 비밀번호, 서비스 계정 키는 화면에 찍지 않습니다(필요하면 끝 4자리만).
- 운영 DB(Supabase) 쓰기는 사장님이 시킬 때만 합니다. 읽기는 됩니다.
- 돈이 나가는 호출(유료 API 등)은 금액을 먼저 알리고 답을 받은 뒤에 합니다.
- Next.js 코드를 쓰기 전에 `node_modules/next/dist/docs/`를 읽습니다(AGENTS.md). 이 버전은 학습 데이터와 다릅니다.

## 앱의 모양

- 서비스: 국내 이름 **마음보따리**, 해외 **Familitale**. Next.js 16 + Supabase. 운영 주소 https://www.familitale.com
- 안드로이드 앱은 **TWA**입니다(운영 웹사이트를 그대로 띄움, 패키지 `kr.yogico.voicestory`). 웹을 배포하면 앱도 바뀝니다.
- 앱 안인지 알아보는 규칙: `src/lib/app-shell.ts` (`?app=android`, referrer `android-app://`, sessionStorage). 앱 안이면 웹 결제 단추를 숨기고 앱 결제로 바꿉니다.
- 아이폰도 같은 방식으로 **웹을 띄우는 얇은 앱(WKWebView) + 애플 결제(StoreKit 2)**로 만드는 것이 기본 계획입니다. `app-shell`에 `ios`를 더해 같은 규칙을 씁니다.

## 애플 계정 상태 (2026-12-11 기준)

- 개발자 프로그램: 조직 **YOGI CORPORATION**, Team ID `AWR62U798X`. 계정 소유자는 재홍 님(contact_ai@yogico.kr). 사장님 Apple 계정은 App Store Connect **관리자**로 들어와 있습니다.
- 유료 앱 계약 체결. 은행(하나은행 KRW), 미국 세금(W-8BEN-E, 한미조약 8조 1항 0%) 완료. 한국 세금 양식, 은행 예금주 확인은 애플 확인 중일 수 있습니다.
- Small Business Program(수수료 15%) 신청함, 승인 대기.
- EU(DSA) 거래자 정보는 미룸 → 처음에는 EU 앱스토어에 내지 않습니다.
- 계약 동의, Small Business 같은 "계정 소유자만" 되는 일은 재홍 님 계정으로 해야 합니다.

## 할 일 순서

1. **Xcode 설치**(App Store). 지금 Mac에는 Command Line Tools만 있습니다. 설치 뒤 `sudo xcode-select -s /Applications/Xcode.app`, 라이선스 동의, Xcode → Settings → Accounts에 사장님 Apple 계정 추가.
2. **번들 ID 정하기**: 안드로이드와 같은 `kr.yogico.voicestory`를 권합니다(사장님 확인). developer.apple.com → Identifiers에서 만들고 *Sign in with Apple*, *In-App Purchase*를 켭니다.
3. **아이폰 앱 틀**: `ios/` 폴더에 SwiftUI + WKWebView. 시작 주소 `https://www.familitale.com/?app=ios`. 위아래 안전 영역, 뒤로 가기 동작, 외부 링크는 Safari로.
4. **애플 결제(StoreKit 2)**: 구글과 같은 상품 구성으로 App Store Connect에 상품을 만듭니다. 구글 상품 표는 `src/lib/google-play-products.ts`입니다.
   - 구독: 월간 `family_pass`, 연간 `family_pass_yearly` (가격: 월 9,900원, 연 99,000원)
   - 단품: `starter_pack`(4,900원), 크레딧 `credit_pack_1~3`(크레딧 수와 값은 관리실 '요금제·가격' 값을 따름)
   - 웹 화면 ↔ 앱 다리: 웹이 "이 상품 사 줘"를 앱에 보내고(WKScriptMessageHandler), 앱이 StoreKit으로 사서 거래 정보(JWS)를 웹에 돌려줍니다.
   - 서버 확인: 구글의 `src/app/api/billing/google/{verify,sync,status}`와 같은 모양으로 `src/app/api/billing/apple/...`을 만들고, App Store Server API로 거래를 확인한 뒤 같은 표(member_plans, credit_lots 등)에 적습니다. 갱신·환불은 App Store Server Notifications V2.
5. **Sign in with Apple 필수**: 지금 로그인은 구글만 있습니다. 애플 심사 지침상 외부 로그인을 쓰면 애플 로그인도 넣어야 합니다. Supabase Auth의 Apple 공급자를 켜고 로그인 화면(`src/app/login/page.tsx`)에 단추를 더합니다.
6. **심사 대비**
   - 4.2(웹 감싸기만 한 앱) 대비: 낭독, 책장, 가족 캐릭터처럼 앱다운 기능이 잘 보이게.
   - 앱 안에서는 웹 결제, 외부 결제 안내를 숨김(안드로이드와 같은 규칙).
   - 계정 삭제가 앱 안에서 되어야 함(이미 있음).
   - 심사 계정: 로그인 화면 캐릭터 그림을 빠르게 5번 누르면 아이디 칸이 열립니다(`src/lib/review-login.ts`). 심사용 아이디 `playreview`가 있고, 비밀번호는 사장님 바탕화면 `동화앱\플레이스토어-자료\심사용-아이디-로그인.txt`에 있습니다. 비밀번호를 화면에 찍지 않습니다.
7. **TestFlight**로 사장님 아이폰에서 시험 → 스토어 정보(스크린샷, 설명) → 심사 제출.

예상: Mac 도착 기준 2~3주, 반려되면 3~4주.

## 참고

- 안드로이드 빌드 방법: `scripts/android/build-twa.mjs` (참고만, iOS와 무관).
- 구글 결제 연결 기록, 크레딧 구조: `src/lib/google-play*.ts`, `supabase-credit-packs.sql` 관련 코드.
