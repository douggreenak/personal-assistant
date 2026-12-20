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
