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
| 애플 결제 확인(앱 → 서버) | `https://www.familitale.com/api/billing/apple/verify` (3절) |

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

## 3. 애플 결제 (`products` · `purchase` · `restore`) — 확정 (2026-12-14)

왜: 아이폰 앱 안에서 디지털 상품(가족 패스·스타트팩·크레딧)을 팔 때는 애플 결제만 써야 합니다(심사 지침 3.1.1). 구독·비소모품이 있으면 "구입 복원" 단추도 있어야 합니다. 웹 결제·플레이 스토어 링크는 아이폰 앱에서 이미 감춰 두었습니다.

큰 줄기:

- 요금제 화면·단추·문구는 지금처럼 **웹이 그립니다.** 앱은 애플 결제 창을 띄우고, 산 결과를 **서버에 직접** 보낸 뒤, 웹에는 결과만 알립니다.
- 상품 ID 는 앱에 고정하지 않습니다. 웹이 메시지에 실어 보냅니다(서버·관리실에서 바꿀 수 있게).
- 누가 샀는지는 `appAccountToken`(= 우리 회원 id, UUID)으로 압니다. 웹이 넘기고, 앱이 애플 결제에 그대로 붙입니다. 애플이 서명한 거래(JWS) 안에 이 값이 들어 있어서 서버는 로그인 확인 없이 회원을 찾습니다.
- 서버가 "받았다"고 답한 뒤에만 `transaction.finish()` 합니다. 앱이 꺼지거나 인터넷이 끊겨도 애플이 다음에 다시 줍니다.

### 상품 ID (구글 플레이와 같음)

| 상품 ID | App Store Connect 종류 | 값(참고) |
|---|---|---|
| `family_pass` | 자동 갱신 구독 · 그룹 "가족 패스" · 1개월 | 9,900원 |
| `family_pass_yearly` | 자동 갱신 구독 · 같은 그룹 · 1년 | 99,000원 |
| `starter_pack` | 비소모품 | 4,900원 |
| `credit_pack_1` · `credit_pack_2` · `credit_pack_3` | 소모품 | 4,900 · 9,900 · 19,900원 |

값은 App Store Connect 에 넣은 것이 기준입니다. 웹은 앱이 알려 준 `displayPrice` 를 그대로 보여 줍니다(3-1).

### 3-1. 상품 값 묻기 (`products`)

```js
window.webkit.messageHandlers.familitale.postMessage({ type: "products", productIds: ["family_pass", "family_pass_yearly", "starter_pack", "credit_pack_1", "credit_pack_2", "credit_pack_3"] })
```

앱이 `Product.products(for: productIds)` 로 찾아 웹에 알립니다.

| 경우 | detail |
|---|---|
| 성공 | `{ "type": "products", "products": [{ "productId": "family_pass", "displayName": "…", "displayPrice": "₩9,900", "price": "9900", "kind": "subscription", "period": "P1M" }, …], "missing": ["<못 찾은 ID>"] }` |
| 실패 | `{ "type": "products", "error": "<설명>" }` |

- `kind`: `subscription` · `nonConsumable` · `consumable`
- `period`: 구독만, ISO 8601(`P1M` 1개월, `P1Y` 1년). 구독이 아니면 뺍니다.
- `price`: `Decimal` 을 문자열로(예 `"9900"`).
- 화면 값과 결제 창 값이 어긋나면 심사에서 걸리므로, 웹은 아이폰 앱에서 `displayPrice` 만 씁니다.

### 3-2. 사기 (`purchase`)

```js
window.webkit.messageHandlers.familitale.postMessage({ type: "purchase", productId: "family_pass", appAccountToken: "<회원 id (UUID)>" })
```

앱:

1. `appAccountToken` 이 UUID 가 아니거나 상품을 못 찾으면 결제 창을 열지 않고 `error`.
2. `product.purchase(options: [.appAccountToken(<UUID>)])` 로 애플 결제 창을 띄웁니다.
3. 결과
   - `.success(.verified(transaction))` → 3-5 로 서버에 보내기(`source: "purchase"`) → 답의 `finish` 가 true 면 `await transaction.finish()`.
   - `.success(.unverified)` → 서버에 보내지 않고 finish 도 하지 않고 `error`.
   - `.userCancelled` → `cancelled`.
   - `.pending`(보호자 승인 대기 등) → `pending`. 승인되면 나중에 `Transaction.updates` 로 옵니다(3-4).
4. 웹에 알림

   | 경우 | detail |
   |---|---|
   | 서버까지 반영됨(서버 답 `ok: true`) | `{ "type": "purchase", "productId": "…", "ok": true }` |
   | 사용자가 창을 닫음 | `{ "type": "purchase", "productId": "…", "cancelled": true }` |
   | 승인 대기 | `{ "type": "purchase", "productId": "…", "pending": true }` |
   | 그 밖의 실패(서버 실패 포함) | `{ "type": "purchase", "productId": "…", "error": "<설명>" }` |

결제는 됐는데 서버가 실패하면 `error` 로 알리되 **finish 하지 않습니다.** 다음에 앱을 열 때 다시 보냅니다(3-4). 웹은 "결제는 됐어요. 반영이 늦어지면 앱을 다시 열어 주세요"처럼 안내합니다.

### 3-3. 구입 복원 (`restore`)

```js
window.webkit.messageHandlers.familitale.postMessage({ type: "restore", appAccountToken: "<회원 id (UUID)>" })
```

앱:

1. `try await AppStore.sync()` — 애플 계정 확인 창이 뜰 수 있습니다. 닫으면 `cancelled`.
2. `Transaction.currentEntitlements` 의 확인된(`verified`) 거래를 하나씩 3-5 로 보냅니다(`source: "restore"`, `appAccountToken` 은 웹이 준 값). 답의 `finish` 가 true 면 finish(이미 끝난 거래라도 괜찮습니다).
3. 웹에 알림: `{ "type": "restore", "ok": true, "count": <서버가 ok 라고 한 수> }` · `{ "type": "restore", "cancelled": true }` · `{ "type": "restore", "error": "<설명>" }`

`currentEntitlements` 에는 살아 있는 구독·비소모품만 나옵니다. 크레딧(소모품)은 복원 대상이 아닙니다.

### 3-4. 늘 켜 둘 것 — 거래 듣기

- 앱이 시작하자마자(웹 화면과 상관없이) `Transaction.updates` 를 듣습니다. 갱신·승인 대기 끝·환불이 여기로 옵니다. 확인된 거래를 3-5 로 보내고(`source: "update"`), `finish` 가 true 면 finish.
- 앱 시작 때 `Transaction.unfinished` 도 한 번 돌며 같은 방법으로 보냅니다(`source: "unfinished"`).
- 서버 답이 `ok: true` 이면 웹에 `{ "type": "purchaseUpdated", "productId": "…" }` 를 알립니다(웹이 잔액·패스를 다시 읽음). 웹이 아직 안 떠 있으면 건너뜁니다.

### 3-5. 서버에 보내기 (앱 → 서버 직접)

```
POST https://www.familitale.com/api/billing/apple/verify
Content-Type: application/json

{ "jws": "<거래 서명 문자열>", "source": "purchase" | "restore" | "update" | "unfinished", "appAccountToken": "<웹이 준 회원 id — 없으면 뺌>" }
```

- `jws`: `VerificationResult<Transaction>` 의 `jwsRepresentation` 그대로.
- 답(200): `{ "ok": true | false, "finish": true | false, "code": "<실패 까닭, 있을 때>" }`
  - 앱은 **`finish` 가 true 일 때만** `transaction.finish()` 합니다.
  - 200 이 아니거나 인터넷 오류면 finish 하지 않습니다(3-4 가 다음에 다시 보냄).
- 로그인 쿠키·토큰은 보내지 않습니다. 서버가 애플 서명을 확인하고 거래 안의 `appAccountToken` 으로 회원을 찾습니다.
- 주소는 꼭 `www.familitale.com` 으로 씁니다(www 없는 주소는 넘겨주기가 끼어듭니다).
- JWS 는 로그에 찍지 않습니다.

서버(Windows)가 지키는 것 — 참고:

- 애플 서명은 서버가 직접 확인합니다(`src/lib/apple-jws.ts`, node:crypto — 외부 라이브러리 없음). JWS 머리(`x5c`)의 인증서 세 장(잎·중간·뿌리)이 차례로 이어지고, 뿌리가 애플 루트 G3(지문 고정)이며, 잎·중간에 애플 표시(OID)가 있고, 서명한 날(`signedDate`)에 세 장 모두 유효하고, ES256 서명이 맞아야 합니다. 그다음 번들 ID `kr.yogico.voicestory` 를 봅니다.
- verify 는 **적기만** 합니다. 가족 패스·스타트팩·크레딧은 웹이 회원 로그인으로 `/api/billing/apple/sync` 를 부를 때 들어갑니다(앱이 `purchase` 의 `ok`·`purchaseUpdated` 를 알리면 웹이 바로 부릅니다). 그래서 앱 쪽 요청을 꾸며도 남의 계정에 이용권을 줄 수 없습니다.
- 환경: Production·Sandbox(TestFlight·심사)는 받고, Sandbox 는 시험 결제로 표시합니다. Xcode(로컬 .storekit 시험)는 반영하지 않고 `{ "ok": false, "finish": true, "code": "xcode" }`.
- 같은 거래를 여러 번 보내도 한 번만 반영합니다(이미 반영했으면 `ok: true, finish: true`).
- 주인(회원) 찾기: 같은 원거래(`originalTransactionId`)에 이미 이어진 회원 → 거래 안의 `appAccountToken`(그 회원이 있으면) → body 의 `appAccountToken`(지금 로그인한 회원 — 거래에 없거나 그 회원이 탈퇴한 경우) 순서. 처음 이어진 회원이 주인이고, 다른 계정에서 구입 복원을 해도 바뀌지 않습니다.
- 주인이 body 의 회원과 다르면(다른 회원 계정으로 산 것) 적기는 하고 `{ "ok": false, "finish": true, "code": "other-owner" }` 로 답합니다 — 앱은 끝내고 웹에 `error: "other-owner"` 를 알립니다(웹이 '그 계정으로 로그인하면 그대로 써요').
- `code` 와 `finish` 짝: `invalid`(서명·모양이 틀림) · `product`(서버가 아직 모르는 상품) · `not-ready`(SQL·열쇠 준비 전) · `db`(그 밖의 DB 오류)는 `finish: false`(앱이 다음에 다시 보냄), `xcode` · `bundle`(다른 앱의 거래) · `other-owner` 는 `finish: true`.
- 갱신·환불·해지는 App Store 서버 알림 V2(`https://www.familitale.com/api/billing/apple/notifications`)로도 받습니다.

### 3-6. 구독 관리 (`manageSubscriptions`)

```js
window.webkit.messageHandlers.familitale.postMessage({ type: "manageSubscriptions" })
```

앱이 `AppStore.showManageSubscriptions(in: <windowScene>)` 를 띄웁니다. 안 되면 `https://apps.apple.com/account/subscriptions` 를 엽니다. 웹에 알릴 것은 없습니다.

### 앱(Mac)이 할 일

- Xcode → Signing & Capabilities → **+ Capability → In-App Purchase**.
- `familitale` 메시지 받는 곳에 `products` · `purchase` · `restore` · `manageSubscriptions` 를 더합니다. 출처 검사는 1절과 같습니다.
- 3-4 의 거래 듣기는 앱 시작 때 한 번만 켭니다(화면이 다시 그려질 때마다 새로 켜지 않게).
- 로컬 시험: StoreKit Configuration 파일(.storekit)에 위 6개 상품을 같은 ID 로 넣고 스킴에서 고릅니다. 이때 거래 환경이 Xcode 라 서버가 `xcode` 로 답하므로, 웹에 `error` 가 가는 것이 맞습니다.

### 웹(Windows)이 할 일

- 아이폰 앱의 요금제 화면: `products` 로 값을 받아 사기 단추, **구입 복원** 단추, 구독 이름·기간·가격·자동 갱신 안내·이용약관·개인정보 링크(심사 지침 3.1.2).
- 서버: `/api/billing/apple/verify` · `/api/billing/apple/notifications`, 반영 SQL, 관리실 결제 목록에 애플 결제도 보이기.

### 사장님이 할 일

- 유료 앱 계약이 활성이 된 뒤: App Store Connect → 마음보따리 → 위 표대로 상품 등록. 처음 만드는 상품은 **앱 1.0 버전과 함께 심사에 냅니다**(버전 화면의 "앱 내 구입 및 구독"에서 고름).
- 앱 정보 → App Store 서버 알림 → 프로덕션·샌드박스 주소 모두 `https://www.familitale.com/api/billing/apple/notifications`(버전 2).

### 시험

1. 로컬(.storekit): 요금제 화면에 ₩ 값이 뜨고, 사기 → 애플 결제 창 → 닫기/사기 결과가 웹에 알려지면 성공.
2. TestFlight(실제 아이폰, 샌드박스 계정): 사기 → 크레딧·패스가 화면에 바로 보이면 성공. 앱을 지웠다 다시 깔고 "구입 복원" → 패스가 돌아오면 성공.
