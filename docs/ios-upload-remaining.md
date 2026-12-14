# 아이폰 앱 TestFlight 업로드 — 남은 일 (2026-12-14 14:53 기준)

## 지금까지 끝난 것 (ios-app 브랜치)

- `ios/` 아이폰 앱 틀 (SwiftUI + WKWebView, 운영 웹 `?app=ios` 로딩)
- 앱 아이콘: 안드로이드와 같은 우주복 캐릭터 (1024px, `AppIcon`)
- 앱 이름(홈 화면): **마음보따리** (`CFBundleDisplayName`)
- 시작 화면(스플래시): 연보라 배경 + 가운데 캐릭터 로고 (`UILaunchScreen`)
- 버전 **1.0.0** (빌드 번호 1), **세로 고정**, 아이폰 전용
- 시뮬레이터(iPhone 17) 실행 확인 완료
- **서명 없는 Archive 생성됨**:
  `~/Library/Developer/Xcode/Archives/2026-12-14/Familitale 1.0.0.xcarchive`

## 막힌 지점 (업로드)

배포용 서명·애플 계정 인증은 **통과**했는데, 마지막에 이 오류로 멈춤:

> App record with bundle identifier "kr.yogico.voicestory" not found on App Store Connect.

즉, **App Store Connect에 번들 ID `kr.yogico.voicestory`인 앱 기록이 없음.**
(개발자 사이트의 Identifier 등록과, App Store Connect의 "앱 만들기"는 서로 다른 단계입니다.)

## 사장님이 확인/결정할 것

1. **App Store Connect → 앱(My Apps)** 에 "마음보따리" 앱이 있는지 확인.
   - 있으면: 그 앱 → **앱 정보(App Information)** → **번들 ID**가 정확히 `kr.yogico.voicestory` 인지 확인.
     다르면 그 번들 ID를 알려주세요(앱 설정을 거기에 맞추면 됩니다).
   - 없으면: **+ → 새로운 앱** 으로 만들기
     - 플랫폼: iOS / 이름: 마음보따리 / 기본 언어: 한국어
     - 번들 ID: `kr.yogico.voicestory` (목록에 없으면, 개발자 사이트 Identifiers에 먼저 등록돼 있어야 보임)
     - SKU: 아무 고유값(예: `familitale-ios`) / 사용자 액세스: 전체
2. 앱 기록이 준비되면 알려주세요. 그러면 제가 **업로드를 다시 시도**합니다(한 번 더 명령 실행).

## 업로드 재시도 방법 (앱 기록 준비 후, 둘 중 하나)

- **A. 자동(제가 실행):** 아래 명령 한 줄이면 서명+업로드까지 됩니다.
  ```bash
  cd ios
  xcodebuild -exportArchive \
    -archivePath "$HOME/Library/Developer/Xcode/Archives/2026-12-14/Familitale 1.0.0.xcarchive" \
    -exportOptionsPlist <exportOptions.plist> \
    -exportPath <내보낼 폴더> -allowProvisioningUpdates
  ```
  (exportOptions: method=app-store-connect, destination=upload, teamID=AWR62U798X, signingStyle=automatic)
- **B. Xcode 화면(사장님 클릭):** Xcode → Window → Organizer → 해당 Archive 선택 →
  **Distribute App → App Store Connect → Upload** → Next 몇 번 → Upload.
  심사 제출은 하지 않음(업로드만).

## 참고 / 주의

- **심사 제출은 하지 않습니다.** TestFlight 업로드까지만.
- 이번 업로드 시 **기기 등록은 필요 없습니다**(배포용 프로파일은 기기 불필요). 처음에 자동 서명이 "개발용"을 만들려다 기기가 없어 실패 → 서명 없는 Archive + 배포 내보내기 방식으로 우회했습니다.
- 업로드가 끝나도 App Store Connect가 빌드를 **처리(수 분~30분)** 한 뒤 TestFlight에 보입니다.
- **저장 주의:** 이 작업 폴더는 이 세션 전용이라, 세션을 지우면 사라집니다.
  `ios-app` 브랜치를 origin(GitHub)에 올려두면 영구 보관됩니다 → 사장님이 "올려줘" 하면 푸시하겠습니다.
  (`main`이 아니라 `ios-app` 브랜치라서 운영 www.familitale.com에는 영향 없음.)

## 다음 단계(원래 계획, 업로드와 별개)

- 웹 `src/lib/app-shell.ts`에 `ios` 추가 → 앱 안에서 웹 결제 숨기기
- Sign in with Apple (애플 심사 필수), 애플 결제(StoreKit 2)
- 실제 아이폰 연결 테스트(내일), 스토어 정보 → 심사 제출
