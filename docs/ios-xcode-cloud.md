# 아이폰 앱 — Xcode Cloud 연결 & 남은 설정 (2026-12-14)

`ios-app` 브랜치에 푸시하면 **자동으로 Archive → TestFlight(내부 테스트)** 가 되도록 하는 설정과,
결제·로그인이 실제로 작동하려면 사장님이 한 번만 해두셔야 하는 것들을 모았습니다.

> 코드(앱)는 Mac 쪽에서 이미 다 만들어 `ios-app`에 올려두었습니다(빌드 3 기준).
> 아래는 **Xcode 화면·App Store Connect·Supabase에서 사장님이 하실 설정**입니다. 제가 대신 못 하는 부분이에요.

---

## 1. Xcode Cloud 연결 (한 번만)

목표: `ios-app` 브랜치에 새 커밋이 올라가면, 클라우드가 알아서 빌드해서 TestFlight에 올려줌.

1. Xcode에서 `ios/Familitale.xcodeproj` 열기
2. 상단 메뉴 **Integrate → Create Workflow** (또는 **Product → Xcode Cloud → Create Workflow**)
3. 제품으로 **Familitale** 선택
4. **소스 저장소 접근 권한 승인**
   - GitHub `yogicoai/Dapp` 에 Xcode Cloud가 접근하도록 브라우저에서 로그인·승인
   - 저장소/조직 **관리자 권한**이 있는 계정으로 해야 합니다
5. 워크플로 설정
   - **Start Conditions(시작 조건)**: Branch Changes → 브랜치 **`ios-app`**
   - **Actions(작업)**: **Archive** → 플랫폼 **iOS**
   - **Post-Actions(후속)**: **TestFlight (Internal Testing)** → 내부 테스터 그룹 선택
   - Environment: 최신 Xcode 버전
6. **Xcode Cloud 약관 동의** — 처음 한 번 필요. **계정 소유자(재홍 님, contact_ai@yogico.kr)** 가 해야 할 수 있습니다. (무료 사용량: 월 25시간)
7. **Save** → 다음부터 `ios-app` 에 푸시하면 자동 실행

사장님이 눌러야 하는 핵심 단계: **4(깃허브 승인), 6(약관 동의, 계정 소유자), 5의 테스터 그룹 선택.**
나머지는 화면 안내대로 다음(Next) 누르면 됩니다.

> 참고: Xcode Cloud는 서명을 클라우드에서 알아서 합니다(우리 프로젝트는 자동 서명 + 팀 `AWR62U798X` 설정돼 있음).
> 자동화를 켠 뒤에는, 지금처럼 제가 수동으로 Archive·업로드할 필요가 없어집니다(빌드 번호만 올려 푸시).

---

## 2. 애플 결제가 실제로 되려면 (App Store Connect)

- **상품 등록**: App Store Connect → 마음보따리 → **앱 내 구입 및 구독**에 아래 6개를 같은 ID로 등록

  | 상품 ID | 종류 | 값(참고) |
  |---|---|---|
  | `family_pass` | 자동 갱신 구독 · 그룹 "가족 패스" · 1개월 | 9,900원 |
  | `family_pass_yearly` | 자동 갱신 구독 · 같은 그룹 · 1년 | 99,000원 |
  | `starter_pack` | 비소모품 | 4,900원 |
  | `credit_pack_1` · `credit_pack_2` · `credit_pack_3` | 소모품 | 4,900 · 9,900 · 19,900원 |

  - 처음 만드는 상품은 **앱 1.0 버전과 함께 심사에 제출**(버전 화면의 "앱 내 구입 및 구독"에서 고름)
- **App Store 서버 알림(V2)**: 앱 정보 → App Store Server Notifications → 프로덕션·샌드박스 **둘 다**
  `https://www.familitale.com/api/billing/apple/notifications`
- **유료 앱 계약**이 활성 상태여야 상품을 만들 수 있습니다.

### 로컬에서 결제 미리 보기(선택)
- Xcode에서 `Product → Scheme → Edit Scheme → Run → Options → StoreKit Configuration` 에
  `ios/Familitale/Familitale.storekit` 선택 → 시뮬레이터에서 가짜 결제로 화면 확인 가능
  (이때는 거래 환경이 Xcode라 서버가 `xcode`로 답하므로 웹에 "반영 안 됨"이 뜨는 게 정상)

---

## 3. 애플 로그인이 실제로 되려면 (Supabase)

- Supabase → Authentication → Providers → **Apple 켜기** → **Client IDs** 에 `kr.yogico.voicestory` → 저장
  (Secret Key는 지금 비워 둬도 됩니다 — 앱 쪽 토큰 로그인 방식이라)
- 구글 로그인용 Redirect URL `kr.yogico.voicestory://login` 은 이미 추가하셨습니다.

---

## 4. 실제 아이폰 테스트 (TestFlight)

1. App Store Connect → TestFlight → **내부 테스터**에 사장님 추가
2. 아이폰에 **TestFlight 앱** 설치 → "마음보따리" 설치
3. 확인할 것: 구글 로그인 · **애플 로그인**(시뮬레이터에선 Apple 계정이 없어 확인 못 한 부분) · 낭독 소리(무음 스위치에도) · 사진 찍기(카메라) · 결제(샌드박스 계정으로 사기/구입 복원)

---

## 지금까지 올라간 빌드

| 빌드 | 들어간 것 |
|---|---|
| 1 | 웹 띄우는 기본 앱, 아이콘·이름·시작화면·세로 고정 |
| 2 | 구글 로그인, 애플 로그인(Sign in with Apple) |
| 3 | 애플 결제(StoreKit 2), 카메라·마이크 권한, 오디오(.playback), 링크 처리, 오프라인 화면 |

모든 앱 코드는 `ios-app` 브랜치에 있습니다. `main`(운영 웹)은 Mac에서 건드리지 않습니다.
