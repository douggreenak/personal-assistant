import SwiftUI

struct SystemView: View {
    @Environment(AppModel.self) private var app
    @Environment(\.scenePhase) private var phase
    @State private var status: ServerStatus?
    @State private var integrations: [Integration] = []
    @State private var claude: ClaudeUsage?
    @State private var events: [Activity] = []
    @State private var confirmRestart = false
    @State private var busy = false
    private static let purposes = ["extract-bg": "Reading incoming mail and messages", "extract": "Reading your own messages and chats", "plan": "Choosing live lookups", "answer": "Answering questions", "help": "Help chat", "setup": "Connecting services", "triage": "Small checks", "other": "Other"]

    var body: some View {
        List {
            OfflineSection { await load() }
            if let s = status {
                Section {
                    LabeledContent("Version", value: "v" + s.version)
                    LabeledContent("Up for", value: Duration.seconds(s.uptimeSec).formatted(.units(allowed: [.days, .hours, .minutes], width: .wide, maximumUnitCount: 2)))
                    LabeledContent("Model", value: s.model)
                    LabeledContent("Time zone", value: s.tz)
                    LabeledContent("Messages", value: "\(s.queue.total) · \(s.queue.pending) waiting · \(s.queue.failing) failing")
                }
            } else { LoadingRow { await load() } }
            if !integrations.isEmpty {
                Section("Connections") {
                    ForEach(integrations.filter(\.configured) + integrations.filter { !$0.configured }) { i in
                        HStack(spacing: 12) { HealthDot(on: i.configured, ok: i.ok); VStack(alignment: .leading) { Text(i.name); Text(i.configured ? i.detail : "Not set up").font(.caption).foregroundStyle(.secondary) } }
                    }
                    NavigationLink("Manage connections") { ConnectorsView() }
                }
            }
            if let c = claude {
                Section {
                    LabeledContent("Calls", value: "\(c.calls)" + (c.failed > 0 ? " · \(c.failed) failed" : ""))
                    LabeledContent("Tokens", value: "\(compact(c.input + c.output + c.cacheRead)) · \(compact(c.output)) written")
                    LabeledContent("Messages skipped", value: "\(c.filtered)")
                    ForEach(c.byPurpose, id: \.self) { p in LabeledContent(Self.purposes[p.purpose] ?? p.purpose, value: "\(p.calls) · \(compact(p.tokens))").font(.footnote) }
                    if let b = c.budget, b.limit > 0 {
                        VStack(alignment: .leading, spacing: 6) { Text("Background reading today: \(b.used) of \(b.limit)").font(.footnote); ProgressView(value: Double(min(b.used, b.limit)), total: Double(b.limit)).tint(b.used >= b.limit ? .red : .brand) }
                    }
                } header: { Text("Claude usage, last 24 hours") }
            }
            if let s = status, !s.bySource.isEmpty { Section("Where messages come from") { ForEach(s.bySource, id: \.self) { LabeledContent($0.source, value: "\($0.n)") } } }
            if !events.isEmpty { Section("Recent changes") { ForEach(events) { ActivityRow(event: $0) } } }
            Section("Maintenance") {
                NavigationLink { LogView() } label: { Label("Server log", systemImage: "text.alignleft") }
                Button { Task { await reindex() } } label: { Label(busy ? "Indexing…" : "Re-index files", systemImage: "folder.badge.gearshape") }.disabled(busy)
                Button(role: .destructive) { confirmRestart = true } label: { Label("Restart assistant", systemImage: "arrow.clockwise") }
            }
        }
        .groupedList().navigationTitle("System").inlineTitle()
        .refreshable { await load() }
        .task(id: phase) { guard phase == .active else { return }; while !Task.isCancelled { await load(); try? await Task.sleep(for: .seconds(20)) } }
        .confirmationDialog("Restart the assistant?", isPresented: $confirmRestart, titleVisibility: .visible) { Button("Restart", role: .destructive) { Task { await app.restartServer(); await load() } } } message: { Text("It is back in a few seconds. Open requests are interrupted; nothing is lost.") }
    }
    func load() async {
        guard let api = app.api else { return }
        async let s: ServerStatus? = app.track { try await api.get("/status") }
        async let c: ClaudeUsage? = app.track { try await api.get("/status/claude") }
        async let e: ActivityReply? = app.track { try await api.get("/activity", ["limit": "10"]) }
        async let i: IntegrationsReply? = app.track { try await api.get("/status/integrations") }
        if let c = await c { claude = c }
        if let e = await e { events = e.events }
        if let s = await s { status = s }
        if let i = await i { integrations = i.integrations }
    }
    func reindex() async {
        guard let api = app.api else { return }
        struct R: Decodable { var indexed: Int; var skipped: Int }
        busy = true; defer { busy = false }
        if let r: R = await app.act(nil, { try await api.post("/admin/reindex", as: R.self) }) { app.notice = Notice(text: "Indexed \(r.indexed), skipped \(r.skipped)") }
    }
}

struct HealthDot: View {
    var on: Bool, ok: Bool?
    var body: some View { Circle().fill(!on ? .gray.opacity(0.5) : ok == false ? .red : .green).frame(width: 10, height: 10).accessibilityLabel(!on ? "Not set up" : ok == false ? "Problem" : "Working") }
}

private struct LogView: View {
    @Environment(AppModel.self) private var app
    @State private var lines: [LogLine] = []
    @State private var errorsOnly = false
    @State private var q = ""
    @State private var loaded = false
    private var shown: [LogLine] { lines.filter { (!errorsOnly || $0.level == "error") && (q.isEmpty || $0.text.localizedCaseInsensitiveContains(q)) }.reversed() }
    var body: some View {
        List {
            Picker("Show", selection: $errorsOnly) { Text("All").tag(false); Text("Errors").tag(true) }.pickerStyle(.segmented).listRowSeparator(.hidden)
            if !loaded { LoadingRow { await load() } } else if shown.isEmpty { ContentUnavailableView("No lines", systemImage: "text.alignleft") }
            ForEach(Array(shown.enumerated()), id: \.offset) { _, l in
                VStack(alignment: .leading, spacing: 2) {
                    Text(l.at.isoDate?.formatted(date: .omitted, time: .standard) ?? l.at).font(.caption2).foregroundStyle(.secondary)
                    Text(l.text).font(.caption.monospaced()).foregroundStyle(l.level == "error" ? .red : .primary).textSelection(.enabled)
                }
            }
        }
        .listStyle(.plain).navigationTitle("Server log").inlineTitle().searchable(text: $q, prompt: "Filter the log")
        .task { await load() }.refreshable { await load() }
    }
    func load() async { if let api = app.api, let r: LogsReply = await app.track({ try await api.get("/logs", ["limit": "250"]) }) { lines = r.lines; loaded = true } }
}
