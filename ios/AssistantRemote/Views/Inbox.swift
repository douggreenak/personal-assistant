import SwiftUI

struct InboxView: View {
    @Environment(AppModel.self) private var app
    @Environment(\.scenePhase) private var phase
    @State private var filter = "all"
    @State private var q = ""
    @State private var messages: [InboxMessage] = []
    @State private var loaded = false
    @State private var adding = false

    var body: some View {
        List {
            OfflineSection { await load() }
            Section { Picker("Show", selection: $filter) { Text("All").tag("all"); Text("Waiting").tag("pending"); Text("Failing").tag("failed"); Text("Processed").tag("done") }
                .pickerStyle(.segmented).listRowBackground(Color.clear).listRowInsets(.init()) }
            Section {
            if !loaded { LoadingRow { await load() } }
            else if messages.isEmpty { ContentUnavailableView("Nothing here", systemImage: "tray", description: Text("Texts, Gmail, Chat, voice notes and connector messages show up as they arrive.")) }
            ForEach(messages) { m in
                NavigationLink { MessageView(message: m) { await load() } } label: { InboxRow(m: m) }
                    .swipeActions { ForEach(MessageAction.for(m)) { a in Button { Task { await a.run(m, app); await load() } } label: { Label(a.title, systemImage: a.icon) }.tint(a == .skip ? .orange : .blue) } }
            }
            }
        }
        .groupedList().navigationTitle("Inbox").inlineTitle()
        .searchable(text: $q, prompt: "Search messages")
        .toolbar { ToolbarItem(placement: .topBarTrailing) { Button { adding = true } label: { Image(systemName: "plus") }.accessibilityLabel("Add a message") } }
        .refreshable { await load() }
        .task(id: "\(filter)|\(q)|\(phase == .active)") {
            guard phase == .active else { return }
            try? await Task.sleep(for: .milliseconds(q.isEmpty ? 0 : 300))
            while !Task.isCancelled { await load(); try? await Task.sleep(for: .seconds(15)) }
        }
        .sheet(isPresented: $adding) { AddMessageSheet { await load() }.notices(app) }
    }
    func load() async {
        guard let api = app.api else { return }
        let f = filter, s = q
        if let r: MessagesReply = await app.track({ try await api.get("/messages", ["filter": f, "limit": "150", "q": s]) }), f == filter, s == q { messages = r.messages; loaded = true }
    }
}

enum MessageAction: String, Identifiable {
    case skip, retry
    var id: String { rawValue }
    var title: String { self == .skip ? "Skip" : "Process again" }
    var icon: String { self == .skip ? "forward.end" : "arrow.clockwise" }
    static func `for`(_ m: InboxMessage) -> [MessageAction] { m.processedAt != nil ? [.retry] : m.failing ? [.retry, .skip] : [.skip] }
    @MainActor func run(_ m: InboxMessage, _ app: AppModel) async {
        guard let api = app.api else { return }
        _ = await app.act(self == .skip ? "Skipped" : "Queued again") { try await api.post("/messages/\(m.id)/\(rawValue)") }
    }
}

private struct InboxRow: View {
    var m: InboxMessage
    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            Image(systemName: m.source == "voice" ? "mic" : m.source.hasPrefix("connector") ? "puzzlepiece.extension" : "envelope").foregroundStyle(.tint).frame(width: 22)
            VStack(alignment: .leading, spacing: 4) {
                Text((m.subject ?? "").isEmpty ? m.body : m.subject!).lineLimit(2)
                Text([m.source, m.sender ?? "", m.receivedAt?.shortTime ?? ""].filter { !$0.isEmpty }.joined(separator: " · ")).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                MessageState(m: m)
            }
        }.padding(.vertical, 2)
    }
}
private struct MessageState: View {
    var m: InboxMessage
    var body: some View {
        if m.processedAt != nil { (m.error ?? "").isEmpty ? Chip(text: "processed", color: .green) : Chip(text: "skipped", color: .orange) }
        else if m.failing { Chip(text: "failing · \(m.attempts ?? 0) \(m.attempts == 1 ? "try" : "tries")", color: .red) }
        else { Chip(text: "waiting", color: .orange) }
    }
}

private struct MessageView: View {
    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss
    var message: InboxMessage
    var changed: () async -> Void
    var body: some View {
        List {
            Section {
                LabeledContent("From", value: [message.sender ?? "", message.source].filter { !$0.isEmpty }.joined(separator: " · "))
                if let d = message.receivedAt?.isoDate { LabeledContent("Received", value: d.formatted(date: .abbreviated, time: .shortened)) }
                HStack { Text("Status"); Spacer(); MessageState(m: message) }
            }
            Section { Text(message.body).textSelection(.enabled) } footer: { if message.body.count >= 600 { Text("Only the first 600 characters are shown.") } }
            if message.failing, let e = message.error { Section("Problem") { Text(e).foregroundStyle(.red).textSelection(.enabled) } }
            Section { ForEach(MessageAction.for(message)) { a in Button { Task { await a.run(message, app); await changed(); dismiss() } } label: { Label(a.title, systemImage: a.icon) } } }
        }
        .groupedList().navigationTitle((message.subject ?? "").isEmpty ? "Message #\(message.id)" : message.subject!).inlineTitle()
    }
}

private struct AddMessageSheet: View {
    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss
    var added: () async -> Void
    @State private var subject = ""
    @State private var text = ""
    @State private var busy = false
    var body: some View {
        NavigationStack {
            Form {
                TextField("Subject (optional)", text: $subject)
                Section { TextField("Message", text: $text, axis: .vertical).lineLimit(5...14) } footer: { Text("Queued like any other message; the assistant will pull items out of it.") }
            }
            .navigationTitle("Add to inbox").inlineTitle()
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) { Button("Add") { Task { await add() } }.disabled(busy || text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty) }
            }
        }
    }
    func add() async {
        guard let api = app.api else { return }
        busy = true; defer { busy = false }
        if await app.act("Queued", { try await api.post("/ingest/message", ["source": "ios", "sourceId": UUID().uuidString, "sender": "me", "subject": subject, "body": text]) }) != nil { await added(); dismiss() }
    }
}
