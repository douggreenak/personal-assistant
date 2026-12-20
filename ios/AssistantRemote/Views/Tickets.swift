import SwiftUI

struct TicketsView: View {
    @Environment(AppModel.self) private var app
    @State private var tickets: [Ticket] = []
    @State private var status = "open"
    @State private var search = ""
    @State private var showNew = false
    @State private var loaded = false

    var body: some View {
        NavigationStack {
            List {
                Picker("Status", selection: $status) { Text("Open").tag("open"); Text("Closed").tag("closed"); Text("All").tag("all") }.pickerStyle(.segmented).listRowBackground(Color.clear)
                ForEach(tickets) { t in
                    NavigationLink(value: t.id) {
                        VStack(alignment: .leading, spacing: 3) {
                            HStack { Text("#\(t.id)").font(.caption.monospaced()).foregroundStyle(.secondary); Text(t.title).lineLimit(2) }
                            HStack(spacing: 8) { Text(t.stageLabel).font(.caption).padding(.horizontal, 8).padding(.vertical, 2).glassCapsule(); Text(t.priority).font(.caption).foregroundStyle(t.priority == "urgent" || t.priority == "high" ? .red : .secondary) }
                        }
                    }
                }
                if loaded && tickets.isEmpty { ContentUnavailableView("No tickets", systemImage: "ticket") }
            }
            .groupedList()
            .navigationTitle("Tickets")
            .navigationDestination(for: Int.self) { TicketDetailView(id: $0) }
            .searchable(text: $search)
            .onSubmit(of: .search) { Task { await load() } }
            .refreshable { await load() }
            .toolbar { ToolbarItem(placement: .topBarTrailing) { Button { showNew = true } label: { Image(systemName: "plus") }.accessibilityLabel("New ticket") } }
            .task(id: status) { await load() }
            .sheet(isPresented: $showNew) { NewTicketSheet { Task { await load() } } }
        }
    }
    func load() async {
        guard let api = app.api else { return }
        var q = ["status": status, "limit": "200"]; if !search.isEmpty { q["q"] = search }
        if let r: TicketsReply = await app.track({ try await api.get("/tickets", q) }) { tickets = r.tickets; loaded = true }
    }
}

struct TicketDetailView: View {
    @Environment(AppModel.self) private var app
    var id: Int
    @State private var detail: TicketDetail?
    @State private var pipelines: [Pipeline] = []
    @State private var comment = ""

    var body: some View {
        List {
            if let d = detail {
                Section { Text(d.ticket.title).font(.headline); if let x = d.ticket.description, !x.isEmpty { Text(x).font(.subheadline) } }
                Section("Status") {
                    LabeledContent("Priority", value: d.ticket.priority)
                    if let r = d.ticket.requester, !r.isEmpty { LabeledContent("Requester", value: r) }
                    if let due = d.ticket.dueAt { LabeledContent("Due", value: due.shortTime) }
                    Picker("Stage", selection: Binding(get: { d.ticket.stageId }, set: { s in Task { await setStage(s) } })) {
                        ForEach(stages(for: d.ticket)) { Text($0.label).tag($0.id) }
                    }
                }
                Section("Activity") {
                    ForEach(d.events.reversed()) { e in
                        VStack(alignment: .leading, spacing: 2) {
                            Text("\(e.actor) · \(e.type.replacingOccurrences(of: "_", with: " "))").font(.caption).foregroundStyle(.secondary)
                            if let b = e.data?["body"]?.string { Text(b) }
                            else if let t = e.data, case .object = t { Text(t.pretty).font(.footnote).foregroundStyle(.secondary) }
                        }
                    }
                }
                Section { HStack { TextField("Add a comment", text: $comment, axis: .vertical); Button { Task { await post() } } label: { Text("Post").frame(minWidth: 32, minHeight: 32) }.buttonStyle(.glass).disabled(comment.trimmingCharacters(in: .whitespaces).isEmpty) } }
            } else { ProgressView() }
        }
        .groupedList()
        .navigationTitle("Ticket #\(id)").inlineTitle()
        .task { await load() }
        .refreshable { await load() }
    }
    func stages(for t: Ticket) -> [Stage] { (pipelines.first { $0.id == t.pipelineId } ?? pipelines.first { $0.isDefault } ?? pipelines.first)?.stages ?? [Stage(id: t.stageId, label: t.stageLabel)] }
    func load() async {
        guard let api = app.api else { return }
        detail = await app.track { try await api.get("/tickets/\(id)") }
        if pipelines.isEmpty, let r: PipelinesReply = await app.track({ try await api.get("/tickets/pipelines") }) { pipelines = r.pipelines }
    }
    func setStage(_ s: String) async {
        guard let api = app.api else { return }
        _ = await app.track { try await api.post("/tickets/\(id)/stage", ["stageId": s]) }; Haptic.success(); await load()
    }
    func post() async {
        guard let api = app.api else { return }
        if await app.track({ try await api.post("/tickets/\(id)/comments", ["body": comment]) }) != nil { comment = ""; await load() }
    }
}

struct NewTicketSheet: View {
    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss
    var created: () -> Void
    @State private var title = ""
    @State private var desc = ""
    @State private var priority = "normal"
    @State private var error: String?
    var body: some View {
        NavigationStack {
            Form {
                TextField("Title", text: $title)
                TextField("Description", text: $desc, axis: .vertical).lineLimit(3...8)
                Picker("Priority", selection: $priority) { ForEach(["low", "normal", "high", "urgent"], id: \.self) { Text($0.capitalized).tag($0) } }
                if let error { Text(error).foregroundStyle(.red) }
            }
            .navigationTitle("New ticket").inlineTitle()
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) { Button("Create") { Task { await create() } }.disabled(title.trimmingCharacters(in: .whitespaces).isEmpty) }
            }
        }
    }
    func create() async {
        guard let api = app.api else { return }
        do { _ = try await api.post("/tickets", ["title": title, "description": desc, "priority": priority]); Haptic.success(); created(); dismiss() }
        catch { self.error = error.localizedDescription }
    }
}
