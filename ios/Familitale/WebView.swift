import SwiftUI
import WebKit
import AuthenticationServices

/// WKWebView를 SwiftUI에서 쓰기 위한 래퍼.
/// - 앞으로/뒤로 스와이프 동작 허용
/// - 서비스 도메인 밖 링크(http/https)는 기본 Safari로 열기
/// - 웹 ↔ 앱 다리(docs/ios-bridge.md): `familitale` 메시지 받기, `familitale-native` 이벤트로 알림
///   - 구글 로그인은 ASWebAuthenticationSession(아이폰 로그인 창)으로 처리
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
                             WKScriptMessageHandler, ASWebAuthenticationPresentationContextProviding {
        weak var webView: WKWebView?
        private var authSession: ASWebAuthenticationSession?

        // MARK: - 네비게이션 (바깥 링크는 외부 브라우저)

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
            // 서비스 도메인 밖으로 나가는 링크는 시스템(Safari 등)에 맡긴다.
            if UIApplication.shared.canOpenURL(target) {
                UIApplication.shared.open(target)
            }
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
            default:
                break   // 아직 정하지 않은 종류(appleLogin, purchase 등)는 무시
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

        // MARK: - 앱 → 웹 알림 (`familitale-native`)

        private func notifyWeb(_ detail: [String: Any]) {
            guard let data = try? JSONSerialization.data(withJSONObject: detail),
                  let json = String(data: data, encoding: .utf8) else { return }
            let js = "window.dispatchEvent(new CustomEvent('familitale-native', { detail: \(json) }))"
            DispatchQueue.main.async { [weak self] in
                self?.webView?.evaluateJavaScript(js)
            }
        }

        // MARK: - ASWebAuthenticationPresentationContextProviding

        func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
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
}
