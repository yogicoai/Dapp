import SwiftUI
import WebKit

/// WKWebView를 SwiftUI에서 쓰기 위한 래퍼.
/// - 앞으로/뒤로 스와이프 동작 허용
/// - 서비스 도메인 밖 링크(http/https)는 기본 Safari로 열기
/// - mailto/tel 등은 시스템에 맡김
struct WebView: UIViewRepresentable {
    let url: URL

    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true
        // 낭독 오디오가 사용자 추가 터치 없이 재생될 수 있게 함
        config.mediaTypesRequiringUserActionForPlayback = []

        let webView = WKWebView(frame: .zero, configuration: config)
        webView.allowsBackForwardNavigationGestures = true
        webView.navigationDelegate = context.coordinator
        webView.uiDelegate = context.coordinator
        webView.isOpaque = false
        webView.backgroundColor = .systemBackground
        webView.scrollView.backgroundColor = .systemBackground
        webView.load(URLRequest(url: url))
        return webView
    }

    func updateUIView(_ uiView: WKWebView, context: Context) {}

    final class Coordinator: NSObject, WKNavigationDelegate, WKUIDelegate {
        /// 서비스 안쪽 링크는 웹뷰에서, 바깥 링크는 외부 브라우저에서 엽니다.
        func webView(
            _ webView: WKWebView,
            decidePolicyFor navigationAction: WKNavigationAction,
            decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
        ) {
            guard let target = navigationAction.request.url else {
                decisionHandler(.allow)
                return
            }

            if let host = target.host, isInternalHost(host) {
                decisionHandler(.allow)
                return
            }

            // 서비스 도메인 밖으로 나가는 링크는 시스템(Safari 등)에 맡깁니다.
            if UIApplication.shared.canOpenURL(target) {
                UIApplication.shared.open(target)
            }
            decisionHandler(.cancel)
        }

        /// target="_blank" 등 새 창 요청은 같은 웹뷰에서 이어 엽니다.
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

        private func isInternalHost(_ host: String) -> Bool {
            host == "familitale.com"
                || host == "www.familitale.com"
                || host.hasSuffix(".familitale.com")
        }
    }
}
