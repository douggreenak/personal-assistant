import SwiftUI

/// Keeps one prompt box the same on every device (the web app does the same in web-src/src/drafts.js):
/// what you type is pushed to the server, and while you are not typing, what another device typed comes in.
private struct DraftSync: ViewModifier {
    struct File: Decodable { var path: String; var name: String?; var type: String?; var size: Int? }
    struct Draft: Decodable { var rev: Int; var text: String; var files: [File] }
    struct Value: Equatable { var text = ""; var files: [String] = [] }

    @Environment(AppModel.self) private var app
    @Environment(\.scenePhase) private var phase
    let key: String
    @Binding var text: String
    @Binding var files: [String]

    @State private var rev = 0
    @State private var synced = Value()
    @State private var touched = false
    @State private var meta: [String: File] = [:]   // names and sizes other devices sent, so pushing back keeps them
    @State private var pending: Task<Void, Never>?
    @State private var busy = false
    @State private var again = false

    private var current: Value { Value(text: text, files: files) }

    func body(content: Content) -> some View {
        content
            .onChange(of: current) { _, now in
                guard now != synced else { return }   // that change came from the server
                touched = true
                if pending == nil { pending = Task { try? await Task.sleep(for: .milliseconds(300)); pending = nil; await sync() } }
            }
            .task(id: phase) {
                await sync()   // on the way out this pushes, on the way back it pulls
                while phase == .active && !Task.isCancelled { try? await Task.sleep(for: .seconds(1)); await sync() }
            }
            .onDisappear { Task { await sync() } }
    }

    private func sync() async {
        guard let api = app.api else { return }
        if busy { again = true; return }
        busy = true
        defer { busy = false; if again { again = false; Task { await sync() } } }
        guard let d: Draft = try? await api.get("/drafts", ["key": key], timeout: 10) else { return }   // offline: the next round tries again
        let now = current, dirty = now != synced, moved = d.rev != rev
        if (moved && (!dirty || !touched)) || (!touched && d.rev > 0 && now == Value()) {
            for f in d.files { meta[f.path] = f }
            synced = Value(text: d.text, files: d.files.map(\.path)); rev = d.rev
            text = synced.text; files = synced.files
        } else if dirty {
            let list: [[String: Any]] = now.files.map { p in
                ["path": p, "name": meta[p]?.name ?? (p as NSString).lastPathComponent, "type": meta[p]?.type ?? "", "size": meta[p]?.size ?? 0]
            }
            guard let r = try? await api.post("/drafts", ["key": key, "text": now.text, "files": list], as: Draft.self) else { return }
            rev = r.rev; synced = now
        }
    }
}

extension View {
    /// `key`: "home", "code:<session id>" or "ext:<terminal key>".
    func syncedDraft(_ key: String, text: Binding<String>, files: Binding<[String]> = .constant([])) -> some View {
        modifier(DraftSync(key: key, text: text, files: files))
    }
}
