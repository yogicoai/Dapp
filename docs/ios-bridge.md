# 아이폰 앱 ↔ 웹 다리 (약속)

아이폰 앱(WKWebView)과 웹(www.familitale.com)이 주고받는 약속입니다. 앱 쪽(Mac, `ios-app` 브랜치)과 웹 쪽(Windows, `main`)이 이 문서 하나를 기준으로 맞춥니다. 웹 코드의 같은 값은 `src/lib/ios-bridge.ts` 에 있고, 시험(`src/lib/ios-bridge.test.ts`)이 이 문서와 이름이 같은지 봅니다.

바꿀 일이 생기면 이 문서부터 고치고, 양쪽에 알립니다.

## 정해진 이름

| 무엇 | 값 |
|---|---|
| 앱이 WKWebView 에 등록하는 메시지 받는 곳 | `familitale` (`window.webkit.messageHandlers.familitale`) |
| 앱이 웹에 알릴 때 쓰는 이벤트 | `familitale-native` (`window.dispatchEvent(new CustomEvent("familitale-native", { detail }))`) |
| 구글 로그인 뒤 돌아올 주소 | `kr.yogico.voicestory://login` |
| 앱 시작 주소 | `https://www.familitale.com/?app=ios` |

웹은 `window.webkit.messageHandlers.familitale` 가 있을 때만 다리를 씁니다. 없으면(웹, 안드로이드, 다리 넣기 전 아이폰 빌드) 지금까지처럼 화면을 구글로 넘깁니다.

## 1. 구글 로그인 (`googleLogin`)

왜: 구글은 앱에 박힌 웹 화면(WKWebView)에서 하는 로그인을 막습니다(403 disallowed_useragent). 사용자 에이전트를 사파리처럼 바꾸는 방법은 구글 정책 위반이라 쓰지 않습니다. 아이폰 로그인 창(ASWebAuthenticationSession)으로 엽니다.

순서:

1. 사용자가 로그인 화면에서 "구글로 시작하기"를 누릅니다.
2. 웹이 Supabase 로 구글 로그인 주소를 만들고(돌아올 곳 `kr.yogico.voicestory://login`) 앱에 넘깁니다.
   ```js
   window.webkit.messageHandlers.familitale.postMessage({ type: "googleLogin", url: "<Supabase 구글 로그인 주소>" })
   ```
3. 앱이 그 주소로 ASWebAuthenticationSession 을 엽니다(callbackURLScheme `kr.yogico.voicestory`).
4. 구글 로그인이 끝나면 Supabase 가 `kr.yogico.voicestory://login#access_token=…&refresh_token=…` 로 돌려보내고, 로그인 창이 닫힙니다.
5. 앱이 결과를 웹에 알립니다(`detail` 은 아래 셋 중 하나).

   | 경우 | detail |
   |---|---|
   | 성공 | `{ "type": "googleLogin", "url": "<돌아온 주소 그대로>" }` |
   | 사용자가 창을 닫음 | `{ "type": "googleLogin", "cancelled": true }` |
   | 그 밖의 실패 | `{ "type": "googleLogin", "error": "<설명>" }` |

6. 웹이 주소에서 로그인 값을 꺼내 로그인을 마치고 서재로 갑니다. 닫았거나 실패하면 단추를 다시 누를 수 있게 돌려놓습니다. (화면은 다시 뜨지 않습니다.)

### 앱(Mac)이 할 일

- 페이지를 열기 전에 `WKUserContentController` 에 `familitale` 메시지 받는 곳을 등록합니다.
- 메시지는 우리 사이트가 보낸 것만 받습니다: `message.frameInfo.isMainFrame` 이고 `message.frameInfo.securityOrigin.host` 가 `www.familitale.com`(또는 `familitale.com`).
- `googleLogin` 의 `url` 은 **https 이고 호스트가 `.supabase.co` 로 끝나며 경로가 `/auth/v1/authorize`** 일 때만 엽니다. 그 밖의 주소는 열지 않고 `error` 로 알립니다.
- ASWebAuthenticationSession:
  - `callbackURLScheme: "kr.yogico.voicestory"` (Info.plist 에 URL 스킴 등록은 없어도 됩니다)
  - `prefersEphemeralWebBrowserSession = false` (사파리의 구글 로그인을 이어 써서 다시 안 쳐도 되게)
  - `presentationContextProvider` 로 앱 창을 넘깁니다.
  - 끝날 때까지 세션을 프로퍼티로 잡아 둡니다(지역 변수면 바로 사라집니다).
  - `ASWebAuthenticationSessionError.canceledLogin` 이면 `cancelled: true`.
- 웹에 알릴 때는 `detail` 을 **JSONSerialization 으로 만든 JSON** 으로 넣습니다. 주소를 문자열로 이어 붙이지 마세요(따옴표·역슬래시가 깨집니다). 메인 스레드에서 `evaluateJavaScript` 합니다.

  ```swift
  func notifyWeb(_ detail: [String: Any]) {
      guard let data = try? JSONSerialization.data(withJSONObject: detail),
            let json = String(data: data, encoding: .utf8) else { return }
      let js = "window.dispatchEvent(new CustomEvent('familitale-native', { detail: \(json) }))"
      DispatchQueue.main.async { self.webView.evaluateJavaScript(js) }
  }
  ```

- 로그인 값(돌아온 주소)은 로그에 찍지 않습니다.

### 사장님이 할 일 (한 번만)

Supabase → Authentication → URL Configuration → **Redirect URLs** → Add URL → `kr.yogico.voicestory://login` → Save.

이게 없으면 Supabase 가 사이트 첫 화면으로 돌려보내서 로그인 창이 닫히지 않습니다.

### 시험

1. 시뮬레이터 앱에서 로그인 화면 → 구글로 시작하기 → 아이폰 로그인 창이 아래에서 올라옵니다("… 로그인하려고 합니다" 확인 창이 먼저 뜰 수 있습니다).
2. 구글 계정으로 로그인 → 창이 닫히고 앱이 서재로 갑니다.
3. 다시 로그인 화면에서 창을 열었다가 닫기 → 단추를 다시 누를 수 있어야 합니다.

## 2. 애플 로그인 (`appleLogin`) — 확정 (2026-12-14)

왜: 구글 로그인이 있는 앱은 애플 로그인도 함께 있어야 합니다(App Store 심사 지침 4.8). 아이폰 앱에서만 단추가 보입니다(웹·안드로이드는 그대로).

순서:

1. 로그인 화면의 "Apple로 계속하기"를 누르면 웹이 무작위 값(nonce)을 만들어 그 **SHA-256 16진수(소문자 64자)** 를 앱에 넘깁니다. 원래 무작위 값은 웹이 들고 있습니다.
   ```js
   window.webkit.messageHandlers.familitale.postMessage({ type: "appleLogin", nonce: "<SHA-256 16진수>" })
   ```
2. 앱이 애플 로그인 창을 띄웁니다.
   - `ASAuthorizationAppleIDProvider().createRequest()`
   - `requestedScopes = [.fullName, .email]`
   - `request.nonce = <받은 값 그대로>` — **앱에서 다시 해시하지 않습니다.** (애플이 이 값을 토큰의 nonce 칸에 그대로 넣고, Supabase 가 웹이 보낸 원래 값의 해시와 맞춰 봅니다.)
   - `ASAuthorizationControllerPresentationContextProviding` 으로 앱 창을 넘깁니다.
3. 앱이 결과를 웹에 알립니다(이벤트·JSON 방식은 1절과 같음).

   | 경우 | detail |
   |---|---|
   | 성공 | `{ "type": "appleLogin", "idToken": "<identityToken 을 UTF-8 문자열로>", "authorizationCode": "<authorizationCode 를 UTF-8 문자열로>", "givenName": "…", "familyName": "…" }` (이름은 애플이 처음 한 번만 줍니다 — 없으면 빼거나 빈 문자열) |
   | 사용자가 창을 닫음 | `{ "type": "appleLogin", "cancelled": true }` (`ASAuthorizationError.canceled`) |
   | 그 밖의 실패 | `{ "type": "appleLogin", "error": "<설명>" }` |

4. 웹이 `supabase.auth.signInWithIdToken({ provider: "apple", token: idToken, nonce: <원래 무작위 값> })` 으로 로그인하고 서재로 갑니다. `authorizationCode` 는 지금은 쓰지 않습니다(회원 탈퇴 때 애플 토큰 철회에 쓸 자리).

### 앱(Mac)이 할 일

- Xcode → Signing & Capabilities → **+ Capability → Sign in with Apple** (App ID 에는 이미 켜 두었습니다).
- `familitale` 메시지 받는 곳에 `appleLogin` 종류를 더합니다. 우리 사이트 메인 프레임에서 온 것만 받는 검사는 1절과 같습니다.
- `nonce` 가 소문자 16진수 64자가 아니면 열지 않고 `error` 로 알립니다.
- 토큰·코드는 로그에 찍지 않습니다.

### 사장님이 할 일 (한 번만)

Supabase → Authentication → Sign In / Providers → **Apple** → 켜기 → **Client IDs** 에 `kr.yogico.voicestory` → 저장. (Secret Key 는 웹에서 애플 로그인을 열 때만 필요해서 지금은 비워 둡니다.)

### 시험

- 시뮬레이터: 설정 앱에서 Apple 계정으로 로그인해 두어야 애플 로그인 창이 뜹니다. 안 되면 실제 아이폰(TestFlight)에서 시험합니다.
- 애플 로그인 → 서재로 가면 성공. 창을 닫으면 단추를 다시 누를 수 있어야 합니다.
- 같은 이메일의 구글 회원이 애플로 들어오면(이메일 가리기 안 함) Supabase 가 같은 회원으로 잇습니다. 이메일 가리기를 고르면 새 회원이 됩니다.

## 3. 애플 결제 (`purchase`) — 아직 안 정함

StoreKit 2 로 산 결과(JWS)를 웹이 서버(`/api/billing/apple/...`)로 보내 확인하는 방식으로 갑니다. 상품 ID 목록은 앱에 고정하지 않고 서버에서 받습니다. 정해지면 여기에 적습니다.
