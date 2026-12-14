import SwiftUI
import AVFoundation

/// 마음보따리 / Familitale iOS 앱 진입점.
/// 운영 웹사이트(https://www.familitale.com)를 WKWebView로 띄우는 얇은 앱입니다.
@main
struct FamilitaleApp: App {
    init() {
        configureAudio()
    }

    var body: some Scene {
        WindowGroup {
            ContentView()
        }
    }

    /// 무음 스위치가 켜져 있어도 낭독·영상 소리가 들리게 한다.
    /// 백그라운드 오디오는 켜지 않는다(앱을 나가면 소리가 멈춤).
    private func configureAudio() {
        let session = AVAudioSession.sharedInstance()
        try? session.setCategory(.playback)
        try? session.setActive(true)
    }
}
