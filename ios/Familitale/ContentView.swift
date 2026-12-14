import SwiftUI

/// 앱의 첫 화면. 운영 웹을 전체 화면으로 띄웁니다.
/// 시작 주소에 `?app=ios`를 붙여, 웹이 "앱 안에서 열렸음"을 알 수 있게 합니다.
struct ContentView: View {
    private let startURL = URL(string: "https://www.familitale.com/?app=ios")!

    var body: some View {
        WebView(url: startURL)
    }
}

#Preview {
    ContentView()
}
