# 마음보따리 / Familitale — iOS 앱

운영 웹(https://www.familitale.com)을 WKWebView로 띄우는 얇은 아이폰 앱입니다.
안드로이드(TWA)와 같은 방식이며, 결제는 이후 StoreKit 2로 붙입니다.

## 기본 정보

- 번들 ID: `kr.yogico.voicestory` (안드로이드와 동일)
- 팀 ID: `AWR62U798X` (YOGI CORPORATION)
- 최소 지원: iOS 16.0
- 시작 주소: `https://www.familitale.com/?app=ios`

## 열기 / 실행

Xcode로 `ios/Familitale.xcodeproj`를 엽니다.
또는 터미널에서 시뮬레이터용 빌드:

```bash
cd ios
xcodebuild -project Familitale.xcodeproj -scheme Familitale \
  -sdk iphonesimulator -configuration Debug \
  -destination 'generic/platform=iOS Simulator' build
```

## 파일

- `Familitale/FamilitaleApp.swift` — 앱 진입점(SwiftUI App)
- `Familitale/ContentView.swift` — 첫 화면(웹뷰 띄우기)
- `Familitale/WebView.swift` — WKWebView 래퍼(외부 링크 처리, 스와이프 뒤로가기)

## 다음 할 일 (docs/ios-handoff.md)

1. (완료) 웹을 띄우는 기본 앱 틀
2. 웹 쪽 `src/lib/app-shell.ts`에 `ios` 추가 — 앱 안에서 웹 결제 숨기기
3. 애플 결제(StoreKit 2) + `src/app/api/billing/apple/...` 서버 확인
4. Sign in with Apple
5. 심사 대비 → TestFlight → 제출
