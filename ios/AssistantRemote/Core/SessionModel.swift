import SwiftUI
import Observation

/// Drives one Claude Code session (a managed one, or an external tmux pane): incremental transcript polling plus every control.
@MainActor @Observable
final class SessionModel {
    enum Kind: Hashable { case managed(String), external(String) }
    let kind: Kind
    let app: AppModel

    var msgs: [ChatMsg] = []
    var results: [String: ToolResult] = [:]
    var live: LiveReply?
    var title = ""
    var error: String?
    var sending = false
    var commands: [SlashCommand] = []
    var usage: SessionUsage?
    var modes: [String] = ["manual", "acceptEdits", "auto", "plan", "dontAsk"]
    var loadedOlder = false
    private(set) var next = 0
    private(set) var start = 0
    private(set) var loadedFirst = false
    var hasOlder: Bool { start > 0 }

    init(kind: Kind, app: AppModel) { self.kind = kind; self.app = app }

    var prefix: String {
        switch kind { case .managed(let id): "/code/sessions/\(id)"; case .external(let k): "/code/external/\(k)" }
    }
    var isManaged: Bool { if case .managed = kind { true } else { false } }
    var state: SessionState { guard let l = live else { return .unknown }; return l.running ? SessionState(raw: l.screen?.state ?? "unknown") : .stopped }
    var running: Bool { live?.running ?? false }

    // MARK: polling
    var attempts = 0
    var diag = ""
    var lastMs = 0
    private var loop: Task<Void, Never>?
    /// Owned by the model, not by a SwiftUI .task, so a view being rebuilt or a task cancelled by navigation can't leave the screen loading forever.
    func beginPolling() {
        guard loop == nil else { return }
        loop = Task { [weak self] in
            var extras = false, usageAt = Date()
            while !Task.isCancelled {
                guard let self else { return }
                await self.poll()
                // Commands and usage wait until the transcript is on screen: the server's first usage scan of a big transcript can take seconds and would hold the transcript up.
                if !extras && self.loadedFirst { extras = true; Task { await self.loadExtras() } }
                if extras, Date().timeIntervalSince(usageAt) > 20 { usageAt = Date(); Task { await self.loadUsage() } }
                let secs = !self.loadedFirst ? 0.3 : (self.state == .working ? 1.2 : 2.5)   // until the first load lands, retry at once
                try? await Task.sleep(for: .seconds(secs))
            }
        }
    }
    func stopPolling() { loop?.cancel(); loop = nil }

    func poll() async {
        attempts += 1
        guard let api = app.api else { diag = "No server address or token."; error = diag; return }
        let t0 = Date(); defer { lastMs = Int(Date().timeIntervalSince(t0) * 1000) }
        do {
            // The first load gets a short timeout: a request that hangs on a stale connection is abandoned and retried on a fresh one.
            let r: LiveReply = loadedFirst ? try await api.get(prefix + "/live", ["after": String(next), "fit": "1"], timeout: 12) : try await api.get(prefix + "/live", ["tail": "40", "fit": "1"], timeout: 5)
            if !loadedFirst { loadedFirst = true; start = r.start ?? 0 }
            merge(r.msgs); next = r.next; live = r; if !r.title.isEmpty { title = r.title }
            error = nil; app.online = true
        } catch is CancellationError { diag = "request cancelled (try \(attempts))"; return
        } catch { self.error = error.localizedDescription; if (error as? APIError)?.status == 0 { app.online = false } }
    }

    private func merge(_ new: [ChatMsg]) {
        for m in new {
            switch m {
            case .result(_, let r): results[r.toolUseId] = r
            case .title, .mode, .other: break
            default:
                if let i = msgs.firstIndex(where: { $0.id == m.id }) { msgs[i] = m } else { msgs.append(m) }
            }
        }
    }

    func loadOlder() async {
        guard let api = app.api, start > 0 else { return }
        if let h: HistoryReply = await app.track({ try await api.get(prefix + "/history", ["before": String(start), "limit": "40"]) }) {
            var older: [ChatMsg] = []
            for m in h.msgs {
                switch m {
                case .result(_, let r): results[r.toolUseId] = r
                case .title, .mode, .other: break
                default: if !msgs.contains(where: { $0.id == m.id }) { older.append(m) }
                }
            }
            msgs.insert(contentsOf: older, at: 0); start = h.start; loadedOlder = true
        }
    }

    func loadExtras() async {
        guard let api = app.api else { return }
        if let c: CommandsReply = await app.track({ try await api.get(prefix + "/commands") }) { commands = c.commands }
        // /live only knows titles Claude wrote; a name given by hand comes from the session itself.
        if title.isEmpty, isManaged, let r: SessionReply = await app.track({ try await api.get(prefix) }) { title = r.session.displayTitle }
        if let s: CodeStatus = await app.track({ try await api.get("/code/status") }) { modes = s.modes }
        await loadUsage()
    }
    func loadUsage() async {
        guard let api = app.api else { return }
        if let u: SessionUsage = await app.track({ try await api.get(prefix + "/usage") }) { usage = u }
    }

    // MARK: actions
    func send(_ text: String) async -> Bool {
        guard let api = app.api, !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return false }
        sending = true; defer { sending = false }
        do { _ = try await api.post(prefix + "/send", ["text": text]); Haptic.tap(); await poll(); return true }
        catch { app.fail(error.localizedDescription); return false }
    }
    func unqueue(index: Int, text: String) async {
        guard let api = app.api else { return }
        _ = await app.act(nil) { try await api.post(prefix + "/unqueue", ["index": index, "text": text]) }
        await poll()
    }
    func keys(_ keys: [String], text: String? = nil) async {
        guard let api = app.api else { return }
        var body: [String: Any] = ["keys": keys]; if let text { body["text"] = text }
        do { _ = try await api.post(prefix + "/keys", body); Haptic.tap() } catch { app.fail(error.localizedDescription) }
        await poll()
    }
    /// The Next / Submit button under a tick-all-that-apply question.
    func askSubmit() async {
        guard let api = app.api else { return }
        do { _ = try await api.post(prefix + "/ask-submit"); Haptic.success() } catch { app.fail(error.localizedDescription) }
        await poll()
    }
    /// Picks an option that opens a text box ("Tell Claude what to do differently"), then types the answer into it.
    func answer(option key: String, text: String, alreadyThere: Bool = false) async -> Bool {
        guard let api = app.api else { return false }
        do {
            if !alreadyThere {
                _ = try await api.post(prefix + "/keys", ["keys": [key]])
                try await Task.sleep(for: .milliseconds(400))   // let Claude Code open its text row
            }
            _ = try await api.post(prefix + "/keys", ["text": text.replacingOccurrences(of: "\n", with: " "), "keys": ["Enter"]])
            Haptic.success(); await poll(); return true
        } catch { app.fail(error.localizedDescription); await poll(); return false }
    }
    func type(_ text: String) async {
        guard let api = app.api else { return }
        do { _ = try await api.post(prefix + "/keys", ["text": text, "keys": [String]()]) } catch { app.fail(error.localizedDescription) }
    }
    func interrupt() async {
        guard let api = app.api, case .managed = kind else { await keys(["Escape"]); return }
        _ = await app.act(nil) { try await api.post(prefix + "/interrupt") }; await poll()
    }
    func control(_ what: String) async {   // start | stop | restart
        guard let api = app.api else { return }
        _ = await app.act(nil) { try await api.post(prefix + "/" + what) }
        try? await Task.sleep(for: .seconds(1)); await poll()
    }
    func setMode(_ mode: String) async {
        guard let api = app.api else { return }
        _ = await app.act(nil) { try await api.post(prefix + "/mode", ["mode": mode]) }; await poll()
    }
    func setModel(_ model: String) async {
        guard let api = app.api else { return }
        _ = await app.act(nil) { try await api.post(prefix + "/model", ["model": model]) }; await poll()
    }
    func rename(_ t: String) async {
        guard let api = app.api else { return }
        if await app.act("Renamed", { try await api.post(prefix, ["title": t], method: "PATCH") }) != nil { title = t }
    }
    func upload(_ data: Data, name: String) async -> String? {
        guard let api = app.api else { return nil }
        return await app.act(nil) { try await api.upload(prefix + "/upload", name: name, data: data) }
    }
    func upload(file: URL, name: String) async -> String? {
        guard let api = app.api else { return nil }
        return await app.act(nil) { try await api.upload(prefix + "/upload", name: name, file: file) }
    }
    func terminal() async -> TermReply? {
        guard let api = app.api else { return nil }
        return await app.track { try await api.get(prefix + "/term") }
    }
    func output(_ cmd: String) async -> String? {
        guard let api = app.api else { return nil }
        struct R: Decodable { var text: String }
        let r: R? = await app.track { try await api.get(prefix + "/output", ["cmd": cmd]) }
        return r?.text
    }
}
