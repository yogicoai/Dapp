import SwiftUI
import WebKit
import AuthenticationServices

/// WKWebView를 SwiftUI에서 쓰기 위한 래퍼.
/// - 앞으로/뒤로 스와이프, 인라인 영상 재생
/// - 링크: 우리 사이트는 앱 안에서, 바깥(메인 프레임·새 창)·mailto·tel 은 시스템으로
/// - 웹 ↔ 앱 다리(docs/ios-bridge.md): `familitale` 메시지, `familitale-native` 이벤트
///   - 구글 로그인(ASWebAuthenticationSession), 애플 로그인(Sign in with Apple), 애플 결제(StoreKit 2)
/// - 첫 화면 로딩 실패(인터넷 끊김)는 model.loadFailed 로 알려 오프라인 화면을 띄운다
struct WebView: UIViewRepresentable {
    @ObservedObject var model: WebViewModel

    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeUIView(context: Context) -> WKWebView {
        context.coordinator.model = model

        // 페이지를 열기 전에 `familitale` 메시지 받는 곳을 등록한다.
        let contentController = WKUserContentController()
        contentController.add(context.coordinator, name: WebBridge.handlerName)

        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true
        // 낭독 오디오·영상이 사용자 추가 터치 없이 재생될 수 있게 함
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
        model.webView = webView
        context.coordinator.store.startOnce()   // 거래 듣기(앱 시작 때 한 번)

        webView.load(URLRequest(url: model.url))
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
        weak var model: WebViewModel?
        private var authSession: ASWebAuthenticationSession?
        private var appleAuthController: ASAuthorizationController?

        lazy var store = StoreBridge(
            notify: { [weak self] detail in self?.notifyWeb(detail) },
            sceneProvider: { [weak self] in self?.webView?.window?.windowScene }
        )

        // MARK: - 네비게이션 / 링크

        func webView(
            _ webView: WKWebView,
            decidePolicyFor navigationAction: WKNavigationAction,
            decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
        ) {
            guard let target = navigationAction.request.url else {
                decisionHandler(.allow)
                return
            }
            // 우리 사이트는 앱 안에서
            if let host = target.host, WebBridge.isInternalHost(host) {
                decisionHandler(.allow)
                return
            }
            // 우리 사이트 밖(또는 mailto·tel 처럼 host 없는 링크):
            // 메인 프레임 이동·새 창은 시스템(사파리·메일 등)으로, 하위 프레임(iframe)은 그대로 둔다.
            let isMainOrNewWindow = navigationAction.targetFrame?.isMainFrame ?? true
            if isMainOrNewWindow {
                UIApplication.shared.open(target)
                decisionHandler(.cancel)
            } else {
                decisionHandler(.allow)
            }
        }

        func webView(
            _ webView: WKWebView,
            createWebViewWith configuration: WKWebViewConfiguration,
            for navigationAction: WKNavigationAction,
            windowFeatures: WKWindowFeatures
        ) -> WKWebView? {
            // target="_blank" — 우리 사이트면 지금 화면에서 이어 연다.
            // (바깥 주소는 위 decidePolicyFor 가 이미 사파리로 보냄)
            if navigationAction.targetFrame == nil {
                webView.load(navigationAction.request)
            }
            return nil
        }

        // MARK: - 첫 화면 로딩 실패 → 오프라인 화면

        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
            model?.loadFailed = false
        }

        func webView(_ webView: WKWebView,
                     didFailProvisionalNavigation navigation: WKNavigation!,
                     withError error: Error) {
            markLoadFailed(error)
        }

        func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
            markLoadFailed(error)
        }

        private func markLoadFailed(_ error: Error) {
            // 사용자가 취소했거나 다른 곳으로 넘어가는 중이면 오류로 보지 않음
            if (error as NSError).code == NSURLErrorCancelled { return }
            model?.loadFailed = true
        }

        // MARK: - 카메라·마이크 (getUserMedia)

        func webView(
            _ webView: WKWebView,
            requestMediaCapturePermissionFor origin: WKSecurityOrigin,
            initiatedByFrame frame: WKFrameInfo,
            type: WKMediaCaptureType,
            decisionHandler: @escaping (WKPermissionDecision) -> Void
        ) {
            // 우리 사이트 메인 프레임의 마이크만 허용(부모 목소리 녹음용).
            if frame.isMainFrame, WebBridge.isInternalHost(origin.host), type == .microphone {
                decisionHandler(.grant)
            } else {
                decisionHandler(.deny)
            }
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
            case "products":
                let ids = (body["productIds"] as? [String]) ?? []
                Task { await store.products(ids: ids) }
            case "purchase":
                if let productId = body["productId"] as? String,
                   let token = body["appAccountToken"] as? String {
                    Task { await store.purchase(productId: productId, appAccountToken: token) }
                } else {
                    notifyWeb(["type": "purchase", "error": "bad request"])
                }
            case "restore":
                if let token = body["appAccountToken"] as? String {
                    Task { await store.restore(appAccountToken: token) }
                } else {
                    notifyWeb(["type": "restore", "error": "no appAccountToken"])
                }
            case "manageSubscriptions":
                Task { await store.manageSubscriptions() }
            default:
                break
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
            session.prefersEphemeralWebBrowserSession = false
            self.authSession = session
            session.start()
        }

        // MARK: - 애플 로그인 (Sign in with Apple)

        private func handleAppleLogin(_ body: [String: Any]) {
            guard let nonce = body["nonce"] as? String, WebBridge.isValidNonce(nonce) else {
                notifyWeb(["type": "appleLogin", "error": "invalid nonce"])
                return
            }

            let request = ASAuthorizationAppleIDProvider().createRequest()
            request.requestedScopes = [.fullName, .email]
            request.nonce = nonce   // 받은 값 그대로 — 다시 해시하지 않는다.

            let controller = ASAuthorizationController(authorizationRequests: [request])
            controller.delegate = self
            controller.presentationContextProvider = self
            self.appleAuthController = controller
            controller.performRequests()
        }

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
