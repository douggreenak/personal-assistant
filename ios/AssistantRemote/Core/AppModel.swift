import SwiftUI
import Observation

/// Connection settings and the shared API client. The token lives in the Keychain, the URL in UserDefaults.
@MainActor @Observable
final class AppModel {
    var serverURL: String { didSet { UserDefaults.standard.set(serverURL, forKey: "serverURL") } }
    var token: String { didSet { Keychain.write("token", token) } }
    var online = true
    var lastError: String?

    init() {
        serverURL = UserDefaults.standard.string(forKey: "serverURL") ?? ""
        token = Keychain.read("token") ?? ""
    }

    var api: API? {
        guard let url = Self.normalize(serverURL), !token.isEmpty else { return nil }
        return API(base: url, token: token)
    }
    var isConfigured: Bool { api != nil }

    static func normalize(_ s: String) -> URL? {
        var t = s.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !t.isEmpty else { return nil }
        if !t.contains("://") { t = "http://" + t }
        while t.hasSuffix("/") { t.removeLast() }
        guard let u = URL(string: t), u.host != nil else { return nil }
        return u
    }

    func signOut() { token = ""; }

    /// Runs a call, remembering whether the server was reachable so the UI can show an offline banner.
    func track<T>(_ work: () async throws -> T) async -> T? {
        do { let v = try await work(); online = true; lastError = nil; return v }
        catch { lastError = error.localizedDescription; if (error as? APIError)?.status == 0 { online = false }; return nil }
    }
}
