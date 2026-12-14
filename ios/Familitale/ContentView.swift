import SwiftUI
import WebKit

/// 앱의 첫 화면. 운영 웹을 전체 화면으로 띄우고,
/// 첫 화면을 못 불러오면(인터넷 끊김) 오프라인 안내 화면을 덮는다.
struct ContentView: View {
    @StateObject private var model = WebViewModel(
        url: URL(string: "https://www.familitale.com/?app=ios")!
    )

    var body: some View {
        ZStack {
            WebView(model: model)
            if model.loadFailed {
                OfflineView { model.reload() }
                    .transition(.opacity)
            }
        }
        .animation(.easeInOut(duration: 0.2), value: model.loadFailed)
    }
}

/// 웹뷰의 상태(로딩 실패)를 SwiftUI 와 나눈다.
final class WebViewModel: ObservableObject {
    let url: URL
    @Published var loadFailed = false
    weak var webView: WKWebView?

    init(url: URL) { self.url = url }

    func reload() {
        loadFailed = false
        guard let webView else { return }
        if webView.url == nil {
            webView.load(URLRequest(url: url))   // 첫 로딩이 아예 실패했을 때
        } else {
            webView.reload()
        }
    }
}

/// 인터넷이 끊겼을 때 빈 화면 대신 보여 주는 안내 + 다시 시도.
struct OfflineView: View {
    let onRetry: () -> Void

    var body: some View {
        VStack(spacing: 16) {
            Image(systemName: "wifi.slash")
                .font(.system(size: 44, weight: .regular))
                .foregroundStyle(.secondary)
            Text("인터넷 연결을 확인해 주세요")
                .font(.headline)
            Text("연결 상태를 확인한 뒤 다시 시도해 주세요.")
                .font(.subheadline)
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
            Button(action: onRetry) {
                Text("다시 시도")
                    .fontWeight(.semibold)
                    .padding(.horizontal, 28)
                    .padding(.vertical, 12)
            }
            .buttonStyle(.borderedProminent)
            .padding(.top, 4)
        }
        .padding(32)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Color(.systemBackground))
    }
}

#Preview {
    OfflineView(onRetry: {})
}
