import SwiftUI
import PhotosUI

struct HomeView: View {
    @Environment(AppModel.self) private var app
    @Environment(\.scenePhase) private var phase
    @State private var status: ServerStatus?
    @State private var items: [Item] = []
    @State private var approvals: [Approval] = []
    @State private var activity: [Activity] = []
    @State private var showApprovals = false

    private func needs(_ i: Item) -> Bool { i.overdue || i.priority == "urgent" }
    private var urgent: [Item] { Array(items.filter(needs).prefix(5)) }
    private var soon: [Item] { Array(items.filter { $0.due != nil && !needs($0) }.sorted { $0.due! < $1.due! }.prefix(5)) }

    var body: some View {
        NavigationStack {
            List {
                OfflineSection { await load() }
                if let s = status {
                    Section { tiles(s) } header: { Text(summary(s)).font(.subheadline).foregroundStyle(.secondary).textCase(nil) }
                        .listRowBackground(Color.clear).listRowInsets(.init())
                } else { LoadingRow { await load() } }
                Section("Tell the assistant") { TellAssistant { await load() } }
                if !approvals.isEmpty {
                    Section {
                        ForEach(approvals.prefix(3)) { a in ApprovalCard(approval: a) { Task { await load() } } }
                        NavigationLink { ApprovalsView() } label: { Text(approvals.count > 3 ? "Review all \(approvals.count)" : "Open approvals") }
                    } header: { Text("\(approvals.count) waiting for you") }
                }
                if status != nil {
                    Section("Needs attention") {
                        if urgent.isEmpty { Label("Nothing overdue or urgent", systemImage: "checkmark.seal").foregroundStyle(.secondary) }
                        ForEach(urgent) { it in ItemRow(item: it) { Task { await load() } } }
                    }
                    Section("Coming up") {
                        if soon.isEmpty { Label("Items with a due date show up here", systemImage: "calendar").foregroundStyle(.secondary) }
                        ForEach(soon) { it in ItemRow(item: it) { Task { await load() } } }
                    }
                    if !activity.isEmpty { Section("Recent activity") { ForEach(activity) { ActivityRow(event: $0) } } }
                }
            }
            .groupedList()
            .navigationTitle(greeting)
            .scrollDismissesKeyboard(.interactively)
            .navigationDestination(isPresented: $showApprovals) { ApprovalsView() }
            .refreshable { await load() }
            .task(id: phase) { guard phase == .active else { return }; while !Task.isCancelled { await load(); try? await Task.sleep(for: .seconds(20)) } }
        }
    }

    private var greeting: String {
        switch Calendar.current.component(.hour, from: Date()) { case 0..<5: "Still up?"; case ..<12: "Good morning"; case ..<18: "Good afternoon"; default: "Good evening" }
    }
    private func summary(_ s: ServerStatus) -> String {
        guard s.items.open > 0 else { return "Nothing open. Enjoy it." }
        return "\(s.items.open) open item\(s.items.open == 1 ? "" : "s")" + (s.items.overdue > 0 ? ", \(s.items.overdue) overdue" : "")
    }
    private func tiles(_ s: ServerStatus) -> some View {
        LazyVGrid(columns: [GridItem(.adaptive(minimum: 150), spacing: 12)], spacing: 12) {
            tile(s.items.open, "Items", "checklist", .blue) { open("") }
            tile(s.items.tickets, "Tickets", "ticket", .teal) { open("ticket") }
            tile(s.items.tasks + s.items.reminders, "Tasks", "checkmark.circle", .green) { open("task") }
            tile(s.approvals, "Need your OK", "checkmark.seal", s.approvals > 0 ? .orange : .gray) { showApprovals = true }
        }
    }
    private func tile(_ n: Int, _ label: String, _ icon: String, _ color: Color, _ go: @escaping () -> Void) -> some View {
        Button(action: go) { TileFace(n: n, label: label, icon: icon, color: color) }.buttonStyle(.plain)
    }
    private func open(_ kind: String) { app.itemsRequest = ItemsRequest(kind: kind); app.tab = .items }

    func load() async {
        guard let api = app.api else { return }
        async let s: ServerStatus? = app.track { try await api.get("/status") }
        async let i: ItemsReply? = app.track { try await api.get("/items", ["state": "open", "limit": "500"]) }
        async let a: ApprovalsReply? = app.track { try await api.get("/approvals") }
        async let e: ActivityReply? = app.track { try await api.get("/activity", ["limit": "8"]) }
        if let i = await i { items = i.items }
        if let a = await a { approvals = a.approvals; app.pendingApprovals = a.approvals.count }
        if let e = await e { activity = e.events }
        if let s = await s { status = s }
    }
}

private struct TileFace: View {
    var n: Int, label: String, icon: String, color: Color
    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Label(label, systemImage: icon).font(.subheadline).foregroundStyle(color).lineLimit(1)
            Text("\(n)").font(.system(.largeTitle, design: .rounded).bold()).contentTransition(.numericText())
        }
        .frame(maxWidth: .infinity, alignment: .leading).padding(14)
        .background(color.opacity(0.13), in: .rect(cornerRadius: 20)).contentShape(.rect)
        .accessibilityElement(children: .ignore).accessibilityLabel("\(label): \(n)").accessibilityAddTraits(.isButton)
    }
}

struct ActivityRow: View {
    var event: Activity
    var body: some View {
        NavigationLink { ItemDetailView(id: event.itemId) } label: {
            VStack(alignment: .leading, spacing: 2) {
                Text(event.title).lineLimit(1)
                Text("\(event.type.replacingOccurrences(of: "_", with: " ")) · \(event.actor) · \(event.at.shortTime)").font(.caption).foregroundStyle(.secondary)
            }
        }
    }
}

/// A picture picked from the library, shrunk and ready to send with `/chat` or `/help`.
struct PickedPicture: Identifiable { let id = UUID(); var name: String; var data: Data; var image: UIImage
    var payload: [String: String] { ["name": name, "data": data.base64EncodedString()] }
    static func load(_ items: [PhotosPickerItem]) async -> [PickedPicture] {
        var out: [PickedPicture] = []
        for (n, it) in items.enumerated() {
            guard let d = try? await it.loadTransferable(type: Data.self), let img = UIImage(data: d) else { continue }
            let scale = min(1, 2000 / max(img.size.width, img.size.height)), size = CGSize(width: img.size.width * scale, height: img.size.height * scale)
            let format = UIGraphicsImageRendererFormat.default(); format.scale = 1
            let small = UIGraphicsImageRenderer(size: size, format: format).image { _ in img.draw(in: CGRect(origin: .zero, size: size)) }
            if let jpeg = small.jpegData(compressionQuality: 0.85) { out.append(PickedPicture(name: "photo-\(n + 1).jpg", data: jpeg, image: small)) }
        }
        return out
    }
}
struct PictureStrip: View {
    @Binding var pictures: [PickedPicture]
    var body: some View {
        if !pictures.isEmpty {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack { ForEach(pictures) { p in
                    Image(uiImage: p.image).resizable().scaledToFill().frame(width: 64, height: 64).clipShape(.rect(cornerRadius: 12))
                        .overlay(alignment: .topTrailing) { Button { pictures.removeAll { $0.id == p.id } } label: { Image(systemName: "xmark.circle.fill").symbolRenderingMode(.palette).foregroundStyle(.white, .black.opacity(0.6)).padding(4) }.buttonStyle(.plain).accessibilityLabel("Remove picture") }
                } }
            }
        }
    }
}

/// Its own view, so a background refresh of Home never touches what is being typed.
private struct TellAssistant: View {
    @Environment(AppModel.self) private var app
    var sent: () async -> Void
    @State private var text = ""
    @State private var reply: String?
    @State private var busy = false
    @State private var picks: [PhotosPickerItem] = []
    @State private var pictures: [PickedPicture] = []
    @FocusState private var focused: Bool
    private var empty: Bool { text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && pictures.isEmpty }
    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            TextField("What should I remember or track?", text: $text, axis: .vertical).lineLimit(2...8).focused($focused)
            PictureStrip(pictures: $pictures)
            HStack {
                PhotosPicker(selection: $picks, maxSelectionCount: 4, matching: .images) { Image(systemName: "photo.badge.plus").frame(width: 44, height: 44).contentShape(.rect) }.buttonStyle(.borderless).accessibilityLabel("Attach pictures")
                Spacer()
                Button { Task { await send() } } label: { Group { if busy { ProgressView() } else { Label("Send", systemImage: "arrow.up") } }.frame(minWidth: 70, minHeight: 32) }
                    .buttonStyle(.glassProminent).disabled(empty || busy)
            }
        }
        .syncedDraft("home", text: $text)
        .onChange(of: picks) { _, p in guard !p.isEmpty else { return }; Task { pictures += await PickedPicture.load(p); picks = [] } }
        if let reply {
            VStack(alignment: .leading, spacing: 8) {
                HStack { Label("Reply", systemImage: "sparkles").font(.caption).foregroundStyle(.secondary); Spacer(); Button("Dismiss") { self.reply = nil }.font(.caption).buttonStyle(.borderless) }
                MarkdownText(text: reply)
            }
        }
    }
    private func send() async {
        guard let api = app.api, !empty else { return }
        busy = true; defer { busy = false }; focused = false
        let sent = text
        let body: [String: Any] = ["text": text, "images": pictures.map(\.payload)]
        if let r: ResultReply = await app.act(nil, { try await api.post("/chat", body, as: ResultReply.self) }) { reply = r.reply ?? "Done."; if text == sent { text = "" }; pictures = []; await sent() }
    }
}
