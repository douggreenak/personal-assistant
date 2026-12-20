import SwiftUI

struct HomeView: View {
    @Environment(AppModel.self) private var app
    @Environment(\.scenePhase) private var phase
    @State private var items: [Item] = []
    @State private var approvals: [Approval] = []
    @State private var loaded = false
    @State private var quick = ""
    @State private var reply: String?
    @State private var busy = false
    @FocusState private var focused: Bool

    var body: some View {
        NavigationStack {
            List {
                if let e = app.lastError, !app.online { Section { ErrorBanner(text: e) { Task { await load() } } }.listRowBackground(Color.clear).listRowInsets(.init()) }
                Section {
                    HStack(spacing: 8) {
                        TextField("Tell the assistant…", text: $quick, axis: .vertical).lineLimit(1...4).focused($focused).onSubmit { Task { await capture() } }
                        Button { Task { await capture() } } label: { Group { if busy { ProgressView() } else { Image(systemName: "arrow.up") } }.frame(width: 44, height: 44) }
                            .buttonStyle(.glassProminent).disabled(quick.trimmingCharacters(in: .whitespaces).isEmpty || busy).accessibilityLabel("Send")
                    }
                    if let reply { Text(reply).font(.footnote).foregroundStyle(.secondary) }
                }
                if !approvals.isEmpty {
                    Section("Needs your approval") { ForEach(approvals) { a in ApprovalCard(approval: a) { Task { await load() } } } }
                }
                ForEach(["ticket", "task", "reminder"], id: \.self) { kind in
                    let list = items.filter { $0.kind == kind }
                    if !list.isEmpty {
                        Section(kind == "ticket" ? "Tickets" : kind == "task" ? "Tasks" : "Reminders") {
                            ForEach(list) { it in ItemRow(item: it) { Task { await load() } } }
                        }
                    }
                }
                if loaded && items.isEmpty && approvals.isEmpty { ContentUnavailableView("All clear", systemImage: "checkmark.seal", description: Text("Nothing open.")) }
            }
            .groupedList()
            .navigationTitle("Home")
            .refreshable { await load() }
            .task(id: phase) { guard phase == .active else { return }; while !Task.isCancelled { await load(); try? await Task.sleep(for: .seconds(20)) } }
        }
    }

    func load() async {
        guard let api = app.api else { return }
        if let r: ItemsReply = await app.track({ try await api.get("/items", ["state": "open"]) }) { items = r.items; loaded = true }
        if let r: ApprovalsReply = await app.track({ try await api.get("/approvals") }) { approvals = r.approvals }
    }
    func capture() async {
        guard let api = app.api else { return }
        let t = quick.trimmingCharacters(in: .whitespacesAndNewlines); guard !t.isEmpty else { return }
        busy = true; defer { busy = false }
        if let r: ResultReply = await app.track({ try await api.post("/chat", ["text": t], as: ResultReply.self) }) { reply = r.reply; quick = ""; Haptic.success(); await load() }
    }
}

struct ItemRow: View {
    @Environment(AppModel.self) private var app
    var item: Item
    var changed: () -> Void
    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(item.title)
            HStack(spacing: 8) {
                if let s = item.stageLabel { Label(s, systemImage: "arrow.right.circle").font(.caption) }
                if let d = item.dueAt { Label(d.shortTime, systemImage: "calendar").font(.caption) }
                if let p = item.priority, p == "high" || p == "urgent" { Text(p).font(.caption.bold()).foregroundStyle(.red) }
            }.foregroundStyle(.secondary)
        }
        .swipeActions(edge: .leading) { Button { Task { await act("ack") } } label: { Label("Done", systemImage: "checkmark") }.tint(.green) }
        .swipeActions(edge: .trailing) { Button { Task { await act("snooze", ["for": "2h"]) } } label: { Label("Snooze 2h", systemImage: "clock") }.tint(.orange)
            Button { Task { await act("snooze", ["for": "tomorrow"]) } } label: { Label("Tomorrow", systemImage: "moon") }.tint(.indigo) }
    }
    func act(_ what: String, _ body: [String: Any] = [:]) async {
        guard let api = app.api else { return }
        _ = await app.track { try await api.post("/items/\(item.id)/\(what)", body) }; Haptic.success(); changed()
    }
}

struct ApprovalCard: View {
    @Environment(AppModel.self) private var app
    var approval: Approval
    var changed: () -> Void
    @State private var busy = false
    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(approval.summary).font(.subheadline.weight(.semibold))
            if let r = approval.reason, !r.isEmpty { Text(r).font(.footnote).foregroundStyle(.secondary) }
            HStack {
                Button("Reject", role: .destructive) { Task { await decide("reject") } }.buttonStyle(.glass)
                Spacer()
                Button("Approve") { Task { await decide("approve") } }.buttonStyle(.glassProminent)
            }.disabled(busy)
        }.padding(.vertical, 4)
    }
    func decide(_ what: String) async {
        guard let api = app.api else { return }
        busy = true; defer { busy = false }
        if await app.track({ try await api.post("/approvals/\(approval.id)/\(what)") }) != nil { Haptic.success(); changed() }
    }
}
