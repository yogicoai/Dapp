import Foundation
import StoreKit
import UIKit

/// 애플 결제(StoreKit 2) 다리 — docs/ios-bridge.md 3절.
///
/// 웹이 `products` · `purchase` · `restore` · `manageSubscriptions` 를 보내면 처리한다.
/// 산 결과(JWS)는 서버(`/api/billing/apple/verify`)에 직접 보내고, 웹에는 결과만 알린다.
/// 서버가 `finish: true` 로 답할 때만 거래를 finish 한다.
final class StoreBridge {
    private let notify: ([String: Any]) -> Void
    private let sceneProvider: () -> UIWindowScene?
    private var updatesTask: Task<Void, Never>?
    private var started = false

    private let verifyURL = URL(string: "https://www.familitale.com/api/billing/apple/verify")!

    init(notify: @escaping ([String: Any]) -> Void,
         sceneProvider: @escaping () -> UIWindowScene?) {
        self.notify = notify
        self.sceneProvider = sceneProvider
    }

    // MARK: - 3-4 거래 듣기 (앱 시작 때 한 번만)

    func startOnce() {
        guard !started else { return }
        started = true

        // 못 끝낸 거래를 한 번 처리
        Task { [weak self] in
            for await result in Transaction.unfinished {
                await self?.process(result, source: "unfinished")
            }
        }
        // 갱신·승인 완료·환불을 계속 듣는다
        updatesTask = Task.detached { [weak self] in
            for await result in Transaction.updates {
                await self?.process(result, source: "update")
            }
        }
    }

    // MARK: - 3-1 상품 값 묻기

    func products(ids: [String]) async {
        do {
            let products = try await Product.products(for: ids)
            let found = Set(products.map { $0.id })
            let missing = ids.filter { !found.contains($0) }
            let list: [[String: Any]] = products.map { product in
                var item: [String: Any] = [
                    "productId": product.id,
                    "displayName": product.displayName,
                    "displayPrice": product.displayPrice,
                    "price": "\(product.price)",
                    "kind": kindString(product.type),
                ]
                if product.type == .autoRenewable,
                   let period = product.subscription?.subscriptionPeriod {
                    item["period"] = iso8601(period)
                }
                return item
            }
            notify(["type": "products", "products": list, "missing": missing])
        } catch {
            notify(["type": "products", "error": error.localizedDescription])
        }
    }

    // MARK: - 3-2 사기

    func purchase(productId: String, appAccountToken: String) async {
        guard let uuid = UUID(uuidString: appAccountToken) else {
            notify(["type": "purchase", "productId": productId, "error": "invalid appAccountToken"])
            return
        }

        let product: Product
        do {
            guard let found = try await Product.products(for: [productId]).first else {
                notify(["type": "purchase", "productId": productId, "error": "product not found"])
                return
            }
            product = found
        } catch {
            notify(["type": "purchase", "productId": productId, "error": error.localizedDescription])
            return
        }

        do {
            let result = try await product.purchase(options: [.appAccountToken(uuid)])
            switch result {
            case .success(let verification):
                switch verification {
                case .verified(let transaction):
                    let server = await send(jws: verification.jwsRepresentation,
                                            source: "purchase",
                                            appAccountToken: appAccountToken)
                    if server.finish { await transaction.finish() }
                    if server.ok {
                        notify(["type": "purchase", "productId": productId, "ok": true])
                    } else {
                        notify(["type": "purchase", "productId": productId,
                                "error": server.code ?? "server"])
                    }
                case .unverified:
                    // 서버에 보내지 않고 finish 도 하지 않는다.
                    notify(["type": "purchase", "productId": productId, "error": "unverified"])
                }
            case .userCancelled:
                notify(["type": "purchase", "productId": productId, "cancelled": true])
            case .pending:
                notify(["type": "purchase", "productId": productId, "pending": true])
            @unknown default:
                notify(["type": "purchase", "productId": productId, "error": "unknown"])
            }
        } catch {
            notify(["type": "purchase", "productId": productId, "error": error.localizedDescription])
        }
    }

    // MARK: - 3-3 구입 복원

    func restore(appAccountToken: String) async {
        guard UUID(uuidString: appAccountToken) != nil else {
            notify(["type": "restore", "error": "invalid appAccountToken"])
            return
        }

        do {
            try await AppStore.sync()  // 애플 계정 확인 창이 뜰 수 있음
        } catch {
            if isCancel(error) {
                notify(["type": "restore", "cancelled": true])
            } else {
                notify(["type": "restore", "error": error.localizedDescription])
            }
            return
        }

        var count = 0
        for await result in Transaction.currentEntitlements {
            guard case .verified(let transaction) = result else { continue }
            let server = await send(jws: result.jwsRepresentation,
                                    source: "restore",
                                    appAccountToken: appAccountToken)
            if server.finish { await transaction.finish() }
            if server.ok { count += 1 }
        }
        notify(["type": "restore", "ok": true, "count": count])
    }

    // MARK: - 3-6 구독 관리

    @MainActor
    func manageSubscriptions() async {
        if let scene = sceneProvider() {
            do {
                try await AppStore.showManageSubscriptions(in: scene)
                return
            } catch {
                // 아래 폴백으로
            }
        }
        if let url = URL(string: "https://apps.apple.com/account/subscriptions") {
            UIApplication.shared.open(url, options: [:], completionHandler: nil)
        }
    }

    // MARK: - 3-4 거래 하나 처리

    private func process(_ result: VerificationResult<Transaction>, source: String) async {
        guard case .verified(let transaction) = result else { return }
        let token = transaction.appAccountToken?.uuidString
        let server = await send(jws: result.jwsRepresentation, source: source, appAccountToken: token)
        if server.finish { await transaction.finish() }
        if server.ok {
            notify(["type": "purchaseUpdated", "productId": transaction.productID])
        }
    }

    // MARK: - 3-5 서버에 보내기

    private func send(jws: String, source: String, appAccountToken: String?)
        async -> (ok: Bool, finish: Bool, code: String?) {
        var request = URLRequest(url: verifyURL)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")

        var body: [String: Any] = ["jws": jws, "source": source]
        if let appAccountToken { body["appAccountToken"] = appAccountToken }
        guard let data = try? JSONSerialization.data(withJSONObject: body) else {
            return (false, false, nil)
        }
        request.httpBody = data
        // JWS 는 로그에 찍지 않는다.

        do {
            let (resData, response) = try await URLSession.shared.data(for: request)
            guard let http = response as? HTTPURLResponse, http.statusCode == 200,
                  let json = try? JSONSerialization.jsonObject(with: resData) as? [String: Any] else {
                return (false, false, nil)  // 200 이 아니면 finish 하지 않음
            }
            let ok = json["ok"] as? Bool ?? false
            let finish = json["finish"] as? Bool ?? false
            let code = json["code"] as? String
            return (ok, finish, code)
        } catch {
            return (false, false, nil)  // 인터넷 오류면 finish 하지 않음
        }
    }

    // MARK: - 도우미

    private func kindString(_ type: Product.ProductType) -> String {
        switch type {
        case .autoRenewable: return "subscription"
        case .nonConsumable: return "nonConsumable"
        case .consumable: return "consumable"
        default: return "other"
        }
    }

    private func iso8601(_ period: Product.SubscriptionPeriod) -> String {
        let unit: String
        switch period.unit {
        case .day: unit = "D"
        case .week: unit = "W"
        case .month: unit = "M"
        case .year: unit = "Y"
        @unknown default: unit = "M"
        }
        return "P\(period.value)\(unit)"
    }

    private func isCancel(_ error: Error) -> Bool {
        if let storeKitError = error as? StoreKitError, case .userCancelled = storeKitError {
            return true
        }
        return false
    }
}
