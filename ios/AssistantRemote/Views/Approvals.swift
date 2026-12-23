import SwiftUI

struct ApprovalsView: View {
    @Environment(AppModel.self) private var app
    @Environment(\.scenePhase) private var phase
    @State private var status = "pending"
    @State private var list: [Approval] = []
    @State private var loaded: String?
    /// Exactly what the confirmation listed, so something that arrives while it is open is not approved with it.
    @State private var approving: [Approval] = []
    @State private var busy = false
    @State private var results: String?

    var body: some View {
        List {
            OfflineSection { await load() }
            Picker("Show", selection: $status) { Text("Waiting").tag("pending"); Text("Approved").tag("approved"); Text("Rejected").tag("rejected") }
                .pickerStyle(.segmented).listRowBackground(Color.clear).listRowInsets(.init())
            if loaded != status { LoadingRow { await load() } }
            else if list.isEmpty {
                ContentUnavailableView(status == "pending" ? "Nothing needs your OK" : "Nothing here", systemImage: "checkmark.seal",
                                       description: Text(status == "pending" ? "The assistant asks before touching money, other people's deadlines, anything outbound, or when unsure." : ""))
            } else { ForEach(list) { a in Section { ApprovalCard(approval: a, full: true) { Task { await load() } } } } }
        }
        .groupedList().navigationTitle("Approvals").inlineTitle()
        .toolbar { if status == "pending", list.count > 1 { ToolbarItem(placement: .topBarTrailing) { Button("Approve all") { approving = list }.disabled(busy) } } }
        .confirmationDialog("Approve all \(approving.count)?", isPresented: Binding(get: { !approving.isEmpty }, set: { if !$0 { approving = [] } }), titleVisibility: .visible) {
            let batch = approving
            Button("Approve all") { Task { await approve(batch) } }
        } message: { Text(approving.prefix(5).map(\.summary).joined(separator: "\n") + (approving.count > 5 ? "\nand \(approving.count - 5) more" : "")) }
        .alert("Approved", isPresented: Binding(get: { results != nil }, set: { if !$0 { results = nil } })) { Button("OK") {} } message: { Text(results ?? "") }
        .refreshable { await load() }
        .task(id: "\(status)|\(phase == .active)") { guard phase == .active else { return }; while !Task.isCancelled { await load(); try? await Task.sleep(for: .seconds(20)) } }
    }
    func load() async {
        guard let api = app.api else { return }
        let want = status
        guard let r: ApprovalsReply = await app.track({ try await api.get("/approvals", ["status": want]) }), want == status else { return }
        list = want == "pending" ? r.approvals : r.approvals.reversed(); loaded = want
        if want == "pending" { app.pendingApprovals = list.count }
    }
    func approve(_ batch: [Approval]) async {
        guard let api = app.api else { return }
        busy = true; defer { busy = false }
        var out: [String] = []
        for a in batch {
            do { let r: ResultReply = try await api.post("/approvals/\(a.id)/approve", as: ResultReply.self); out.append(r.result ?? "#\(a.id) approved") }
            catch { out.append("#\(a.id) failed: \(error.localizedDescription)") }
        }
        results = out.joined(separator: "\n"); await load()
    }
}

struct ApprovalCard: View {
    @Environment(AppModel.self) private var app
    var approval: Approval
    var full = false
    var changed: () -> Void
    @State private var busy = false
    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            if full {
                HStack { if approval.kind == "connector" { Chip(text: "connector", color: .orange) }
                    Text("#\(approval.id)" + (approval.createdAt.map { " · " + $0.shortTime } ?? "")).font(.caption).foregroundStyle(.secondary) }
            }
            Text(approval.summary).font(.subheadline.weight(.semibold))
            if let r = approval.reason, !r.isEmpty { Text("Why I asked: \(r)").font(.footnote).foregroundStyle(.secondary) }
            if full, let t = approval.payload?["trigger"], let excerpt = t["excerpt"]?.string {
                VStack(alignment: .leading, spacing: 4) {
                    let sender = t["sender"]?.string ?? ""
                    Text("The message that caused this" + (sender.isEmpty ? "" : " (from \(sender == "me" ? "you" : sender))")).font(.caption).foregroundStyle(.secondary)
                    Text(excerpt).font(.footnote).textSelection(.enabled)
                }.padding(10).frame(maxWidth: .infinity, alignment: .leading).background(.primary.opacity(0.06), in: .rect(cornerRadius: 12))
            }
            if full, let p = approval.payload { DisclosureGroup("Details") { CodeBlock(text: p.outline(), maxHeight: 220) }.font(.footnote) }
            if approval.status == nil || approval.status == "pending" {
                HStack {
                    Button("Reject", role: .destructive) { Task { await decide("reject") } }.buttonStyle(.glass)
                    Spacer()
                    Button("Approve") { Task { await decide("approve") } }.buttonStyle(.glassProminent)
                }.disabled(busy)
            } else { Chip(text: approval.status ?? "", color: approval.status == "approved" ? .green : .red) }
        }.padding(.vertical, 4)
    }
    func decide(_ what: String) async {
        guard let api = app.api else { return }
        busy = true; defer { busy = false }
        guard let r: ResultReply = await app.act(nil, { try await api.post("/approvals/\(approval.id)/\(what)", as: ResultReply.self) }) else { return }
        // The server answers 200 even when carrying it out failed, and says so in the text.
        if let t = r.result { if t.contains("but it failed") { app.fail(t) } else { app.notice = Notice(text: t) } }
        changed()
    }
}
