import SwiftUI

/// 마음보따리 / Familitale iOS 앱 진입점.
/// 운영 웹사이트(https://www.familitale.com)를 WKWebView로 띄우는 얇은 앱입니다.
/// 안드로이드(TWA)와 같은 방식이며, 결제는 이후 StoreKit 2로 붙입니다.
@main
struct FamilitaleApp: App {
    var body: some Scene {
        WindowGroup {
            ContentView()
        }
    }
}
