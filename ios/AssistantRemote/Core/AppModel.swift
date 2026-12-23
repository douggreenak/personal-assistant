import SwiftUI
import Observation

/// Connection settings and the shared API client. The token lives in the Keychain, the URL in UserDefaults.
@MainActor @Observable
final class AppModel {
    var serverURL: String { didSet { UserDefaults.standard.set(serverURL, forKey: "serverURL") } }
    var token: String { didSet { Keychain.write("token", token) } }
    var online = true
    var lastError: String?
    /// A short message shown over whatever is on screen (see Notices.swift).
    var notice: Notice?
    var tab: AppTab = .code
    /// Set by a Home tile: the filter Items should open with.
    var itemsRequest: ItemsRequest?
    var pendingApprovals = 0

    init() {
        serverURL = UserDefaults.standard.string(forKey: "serverURL") ?? ""
        token = Keychain.read("token") ?? ""
        #if DEBUG
        // UI tests sign in this way (the address comes from a "-serverURL" launch argument); the token is not saved, and saved item filters start fresh.
        if let t = ProcessInfo.processInfo.environment["UITEST_TOKEN"] {
            token = t
            for k in ["items.state", "items.kind", "items.due", "items.sort"] { UserDefaults.standard.removeObject(forKey: k) }
        }
        #endif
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
        catch is CancellationError { return nil }
        catch { lastError = error.localizedDescription; if (error as? APIError)?.status == 0 { online = false }; return nil }
    }

    /// Runs something the owner asked for. Unlike `track`, a failure is always shown, and only a success feels like one.
    func act<T>(_ done: String? = nil, _ work: () async throws -> T) async -> T? {
        do {
            let v = try await work(); online = true; lastError = nil; Haptic.success()
            if let done { notice = Notice(text: done) }
            return v
        } catch is CancellationError { return nil }
        catch { if (error as? APIError)?.status == 0 { online = false }; fail(error.localizedDescription); return nil }
    }
    func fail(_ message: String) { notice = Notice(text: message, isError: true); Haptic.warn() }

    /// Restarts the assistant and waits until it answers again.
    func restartServer() async {
        guard let api, await act("Restarting…", { try await api.post("/admin/restart") }) != nil else { return }
        struct Health: Decodable { var ok: Bool }
        for i in 0..<40 {
            try? await Task.sleep(for: .seconds(1.5))
            if i > 1, let h: Health = try? await api.get("/healthz", timeout: 4), h.ok { online = true; notice = Notice(text: "Back online"); Haptic.success(); return }
        }
        fail("The assistant has not come back yet. Check it on the server.")
    }
}
