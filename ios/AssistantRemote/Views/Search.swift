import SwiftUI

/// Searches items, messages and indexed files at once.
struct SearchView: View {
    @Environment(AppModel.self) private var app
    @State private var q = ""
    @State private var hits: [SearchHit] = []
    @State private var searched = ""
    @State private var problem: String?
    private var trimmed: String { q.trimmingCharacters(in: .whitespaces) }
    var body: some View {
        NavigationStack {
            List {
                if trimmed.isEmpty { ContentUnavailableView("Search everything", systemImage: "magnifyingglass", description: Text("Items, messages and indexed files.")).listRowSeparator(.hidden) }
                else if let problem { ContentUnavailableView("Search failed", systemImage: "wifi.exclamationmark", description: Text(problem)) }
                else if searched == trimmed && hits.isEmpty { ContentUnavailableView.search(text: trimmed) }
                else if hits.isEmpty { ProgressView().frame(maxWidth: .infinity) }
                if !trimmed.isEmpty { ForEach(Array(hits.enumerated()), id: \.offset) { _, h in
                    NavigationLink { if h.kind == "item" { ItemDetailView(id: h.ref) } else { HitView(hit: h) } } label: {
                        HStack(alignment: .top, spacing: 12) {
                            Image(systemName: icon(h)).foregroundStyle(.tint).frame(width: 22)
                            VStack(alignment: .leading, spacing: 3) {
                                Text(h.title.isEmpty ? String(h.snippet.prefix(80)) : h.title).lineLimit(2)
                                Text(h.snippet).font(.caption).foregroundStyle(.secondary).lineLimit(2)
                            }
                        }
                    }
                } }
            }
            .listStyle(.plain).navigationTitle("Search")
            .searchable(text: $q, placement: .navigationBarDrawer(displayMode: .always), prompt: "Items, messages, files")
            .task(id: trimmed) { await find() }
        }
    }
    private func icon(_ h: SearchHit) -> String { h.kind == "item" ? "checklist" : h.kind == "doc" ? "doc.text" : "envelope" }
    private func find() async {
        let s = trimmed; problem = nil
        guard let api = app.api, !s.isEmpty else { hits = []; return }
        try? await Task.sleep(for: .milliseconds(250)); if Task.isCancelled { return }
        do { let r: SearchReply = try await api.get("/search", ["q": s]); if !Task.isCancelled { hits = r.hits; searched = s } }
        catch is CancellationError {} catch { if !Task.isCancelled { hits = []; problem = error.localizedDescription } }
    }
}
private struct HitView: View {
    var hit: SearchHit
    var body: some View {
        List { Section { Text(hit.snippet).textSelection(.enabled) } header: { Text(hit.kind == "doc" ? "File" : "Message" + ((hit.source ?? "").isEmpty ? "" : " · \(hit.source!)")) } }
            .groupedList().navigationTitle(hit.title.isEmpty ? "Result" : hit.title).inlineTitle()
    }
}
