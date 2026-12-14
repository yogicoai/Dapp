import SwiftUI
import WebKit
import AuthenticationServices

/// WKWebView를 SwiftUI에서 쓰기 위한 래퍼.
/// - 앞으로/뒤로 스와이프 동작 허용
/// - 서비스 도메인 밖 링크(http/https, mailto, tel 등)는 시스템(Safari·메일 등)으로 열기
/// - 웹 ↔ 앱 다리(docs/ios-bridge.md): `familitale` 메시지 받기, `familitale-native` 이벤트로 알림
///   - 구글 로그인: ASWebAuthenticationSession
///   - 애플 로그인: Sign in with Apple (ASAuthorizationController)
struct WebView: UIViewRepresentable {
    let url: URL

    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeUIView(context: Context) -> WKWebView {
        // 페이지를 열기 전에 `familitale` 메시지 받는 곳을 등록한다.
        let contentController = WKUserContentController()
        contentController.add(context.coordinator, name: WebBridge.handlerName)

        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true
        // 낭독 오디오가 사용자 추가 터치 없이 재생될 수 있게 함
        config.mediaTypesRequiringUserActionForPlayback = []
        config.userContentController = contentController

        let webView = WKWebView(frame: .zero, configuration: config)
        webView.allowsBackForwardNavigationGestures = true
        webView.navigationDelegate = context.coordinator
        webView.uiDelegate = context.coordinator
        webView.isOpaque = false
        webView.backgroundColor = .systemBackground
        webView.scrollView.backgroundColor = .systemBackground
        context.coordinator.webView = webView
        webView.load(URLRequest(url: url))
        return webView
    }

    func updateUIView(_ uiView: WKWebView, context: Context) {}

    static func dismantleUIView(_ uiView: WKWebView, coordinator: Coordinator) {
        uiView.configuration.userContentController
            .removeScriptMessageHandler(forName: WebBridge.handlerName)
    }

    final class Coordinator: NSObject, WKNavigationDelegate, WKUIDelegate,
                             WKScriptMessageHandler,
                             ASWebAuthenticationPresentationContextProviding,
                             ASAuthorizationControllerDelegate,
                             ASAuthorizationControllerPresentationContextProviding {
        weak var webView: WKWebView?
        private var authSession: ASWebAuthenticationSession?
        private var appleAuthController: ASAuthorizationController?

        // MARK: - 네비게이션 (바깥 링크는 외부 앱으로)

        func webView(
            _ webView: WKWebView,
            decidePolicyFor navigationAction: WKNavigationAction,
            decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
        ) {
            guard let target = navigationAction.request.url else {
                decisionHandler(.allow)
                return
            }
            if let host = target.host, WebBridge.isInternalHost(host) {
                decisionHandler(.allow)
                return
            }
            // 서비스 도메인 밖으로 나가는 링크는 시스템에 맡긴다.
            // (canOpenURL 검사 없이 바로 open — mailto 등이 막히지 않게)
            UIApplication.shared.open(target)
            decisionHandler(.cancel)
        }

        func webView(
            _ webView: WKWebView,
            createWebViewWith configuration: WKWebViewConfiguration,
            for navigationAction: WKNavigationAction,
            windowFeatures: WKWindowFeatures
        ) -> WKWebView? {
            if navigationAction.targetFrame == nil {
                webView.load(navigationAction.request)
            }
            return nil
        }

        // MARK: - 웹 → 앱 메시지 (`familitale`)

        func userContentController(
            _ userContentController: WKUserContentController,
            didReceive message: WKScriptMessage
        ) {
            // 우리 사이트의 메인 프레임에서 온 메시지만 받는다.
            guard message.name == WebBridge.handlerName,
                  message.frameInfo.isMainFrame,
                  WebBridge.isInternalHost(message.frameInfo.securityOrigin.host),
                  let body = message.body as? [String: Any],
                  let type = body["type"] as? String else {
                return
            }

            switch type {
            case "googleLogin":
                handleGoogleLogin(body)
            case "appleLogin":
                handleAppleLogin(body)
            default:
                break   // 아직 정하지 않은 종류(purchase 등)는 무시
            }
        }

        // MARK: - 구글 로그인 (ASWebAuthenticationSession)

        private func handleGoogleLogin(_ body: [String: Any]) {
            guard let urlString = body["url"] as? String,
                  let authURL = URL(string: urlString),
                  WebBridge.isAllowedAuthURL(authURL) else {
                notifyWeb(["type": "googleLogin", "error": "invalid auth url"])
                return
            }

            let session = ASWebAuthenticationSession(
                url: authURL,
                callbackURLScheme: WebBridge.callbackScheme
            ) { [weak self] callbackURL, error in
                guard let self else { return }
                self.authSession = nil

                if let callbackURL {
                    // 돌아온 주소는 로그에 찍지 않는다.
                    self.notifyWeb(["type": "googleLogin", "url": callbackURL.absoluteString])
                } else if let authError = error as? ASWebAuthenticationSessionError,
                          authError.code == .canceledLogin {
                    self.notifyWeb(["type": "googleLogin", "cancelled": true])
                } else {
                    self.notifyWeb(["type": "googleLogin",
                                    "error": error?.localizedDescription ?? "unknown"])
                }
            }

            session.presentationContextProvider = self
            // 사파리의 구글 로그인을 이어 써서 다시 안 쳐도 되게.
            session.prefersEphemeralWebBrowserSession = false
            // 세션이 끝날 때까지 잡아 둔다(지역 변수면 바로 사라진다).
            self.authSession = session
            session.start()
        }

        // MARK: - 애플 로그인 (Sign in with Apple)

        private func handleAppleLogin(_ body: [String: Any]) {
            // nonce 는 소문자 16진수 64자여야 한다(웹이 보낸 SHA-256 16진수).
            guard let nonce = body["nonce"] as? String, WebBridge.isValidNonce(nonce) else {
                notifyWeb(["type": "appleLogin", "error": "invalid nonce"])
                return
            }

            let request = ASAuthorizationAppleIDProvider().createRequest()
            request.requestedScopes = [.fullName, .email]
            // 받은 값 그대로 — 앱에서 다시 해시하지 않는다.
            request.nonce = nonce

            let controller = ASAuthorizationController(authorizationRequests: [request])
            controller.delegate = self
            controller.presentationContextProvider = self
            // 끝날 때까지 잡아 둔다.
            self.appleAuthController = controller
            controller.performRequests()
        }

        // MARK: - ASAuthorizationControllerDelegate

        func authorizationController(
            controller: ASAuthorizationController,
            didCompleteWithAuthorization authorization: ASAuthorization
        ) {
            self.appleAuthController = nil

            guard let credential = authorization.credential as? ASAuthorizationAppleIDCredential,
                  let tokenData = credential.identityToken,
                  let idToken = String(data: tokenData, encoding: .utf8) else {
                notifyWeb(["type": "appleLogin", "error": "no identity token"])
                return
            }

            // 토큰·코드는 로그에 찍지 않는다.
            var detail: [String: Any] = ["type": "appleLogin", "idToken": idToken]
            if let codeData = credential.authorizationCode,
               let code = String(data: codeData, encoding: .utf8) {
                detail["authorizationCode"] = code
            }
            // 이름은 애플이 처음 한 번만 준다 — 있으면 담고 없으면 뺀다.
            if let given = credential.fullName?.givenName, !given.isEmpty {
                detail["givenName"] = given
            }
            if let family = credential.fullName?.familyName, !family.isEmpty {
                detail["familyName"] = family
            }
            notifyWeb(detail)
        }

        func authorizationController(
            controller: ASAuthorizationController,
            didCompleteWithError error: Error
        ) {
            self.appleAuthController = nil
            if let authError = error as? ASAuthorizationError, authError.code == .canceled {
                notifyWeb(["type": "appleLogin", "cancelled": true])
            } else {
                notifyWeb(["type": "appleLogin", "error": error.localizedDescription])
            }
        }

        // MARK: - 앱 → 웹 알림 (`familitale-native`)

        private func notifyWeb(_ detail: [String: Any]) {
            guard let data = try? JSONSerialization.data(withJSONObject: detail),
                  let json = String(data: data, encoding: .utf8) else { return }
            let js = "window.dispatchEvent(new CustomEvent('familitale-native', { detail: \(json) }))"
            DispatchQueue.main.async { [weak self] in
                self?.webView?.evaluateJavaScript(js)
            }
        }

        // MARK: - 로그인 창을 올릴 위치

        func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
            anchor()
        }

        func presentationAnchor(for controller: ASAuthorizationController) -> ASPresentationAnchor {
            anchor()
        }

        private func anchor() -> ASPresentationAnchor {
            if let window = webView?.window { return window }
            let scene = UIApplication.shared.connectedScenes
                .first { $0.activationState == .foregroundActive } as? UIWindowScene
            return scene?.keyWindow ?? ASPresentationAnchor()
        }
    }
}

/// 웹 ↔ 앱 다리의 약속 값과 검사 (docs/ios-bridge.md 기준).
enum WebBridge {
    static let handlerName = "familitale"
    static let callbackScheme = "kr.yogico.voicestory"

    static func isInternalHost(_ host: String) -> Bool {
        host == "familitale.com"
            || host == "www.familitale.com"
            || host.hasSuffix(".familitale.com")
    }

    /// googleLogin 의 url 은 https 이고 호스트가 `.supabase.co` 로 끝나며 경로가 `/auth/v1/authorize` 일 때만 연다.
    static func isAllowedAuthURL(_ url: URL) -> Bool {
        guard url.scheme == "https", let host = url.host else { return false }
        return host.hasSuffix(".supabase.co") && url.path == "/auth/v1/authorize"
    }

    /// appleLogin 의 nonce 는 소문자 16진수 64자여야 한다.
    static func isValidNonce(_ s: String) -> Bool {
        s.count == 64 && s.allSatisfy { ("0"..."9").contains($0) || ("a"..."f").contains($0) }
    }
}
