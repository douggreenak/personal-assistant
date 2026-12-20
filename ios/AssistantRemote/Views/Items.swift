import SwiftUI
import UniformTypeIdentifiers

/// Tasks and tickets in one list. Tap a row to open the item's page.
struct ItemsView: View {
    @Environment(AppModel.self) private var app
    @State private var items: [Item] = []
    @State private var state = "open"
    @State private var kind = ""
    @State private var search = ""
    @State private var showNew = false
    @State private var loaded = false

    var body: some View {
        NavigationStack {
            List {
                Picker("State", selection: $state) { Text("Open").tag("open"); Text("Done").tag("done"); Text("All").tag("all") }.pickerStyle(.segmented).frame(minHeight: 44).listRowBackground(Color.clear)
                Picker("Type", selection: $kind) { Text("Everything").tag(""); Text("Tickets").tag("ticket"); Text("Tasks").tag("task") }.pickerStyle(.segmented).frame(minHeight: 44).listRowBackground(Color.clear)
                ForEach(items) { it in ItemRow(item: it) { Task { await load() } } }
                if loaded && items.isEmpty { ContentUnavailableView("Nothing here", systemImage: "checklist") }
            }
            .groupedList()
            .navigationTitle("Items")
            .searchable(text: $search)
            .onSubmit(of: .search) { Task { await load() } }
            .refreshable { await load() }
            .toolbar { ToolbarItem(placement: .topBarTrailing) { Button { showNew = true } label: { Image(systemName: "plus") }.accessibilityLabel("New item") } }
            .task(id: "\(state)|\(kind)") { await load() }
            .sheet(isPresented: $showNew) { NewItemSheet { Task { await load() } } }
        }
    }
    func load() async {
        guard let api = app.api else { return }
        var q = ["state": state, "limit": "300"]; if !kind.isEmpty { q["kind"] = kind }; if !search.isEmpty { q["q"] = search }
        if let r: ItemsReply = await app.track({ try await api.get("/items", q) }) { items = r.items; loaded = true }
    }
}

/// One row (used on Home and in the list): taps open the item, swipes finish or snooze it.
struct ItemRow: View {
    @Environment(AppModel.self) private var app
    var item: Item
    var changed: () -> Void
    var body: some View {
        NavigationLink { ItemDetailView(id: item.id) } label: {
            VStack(alignment: .leading, spacing: 4) {
                HStack(spacing: 6) {
                    if let n = item.number { Text("#\(n)").font(.caption.monospaced()).foregroundStyle(.secondary) }
                    Text(item.title).lineLimit(2).strikethrough(!item.open)
                }
                HStack(spacing: 8) {
                    if item.isTicket { Image(systemName: "ticket").font(.caption) }
                    if let s = item.stageLabel { Text(s).font(.caption).padding(.horizontal, 8).padding(.vertical, 2).glassCapsule() }
                    if let p = item.progress, p > 0, p < 100 { Label("\(p)%", systemImage: "chart.pie").font(.caption) }
                    if let a = item.assignee, !a.isEmpty { Label(a, systemImage: "person").font(.caption) }
                    if let d = item.dueAt { Label(d.shortTime, systemImage: "calendar").font(.caption) }
                    if let p = item.priority, p == "high" || p == "urgent" { Text(p).font(.caption.bold()).foregroundStyle(.red) }
                }.foregroundStyle(.secondary)
                if let t = item.tags, !t.isEmpty { Text(t.map { "#\($0)" }.joined(separator: " ")).font(.caption2).foregroundStyle(.tertiary) }
            }.frame(minHeight: 44, alignment: .leading)
        }
        .swipeActions(edge: .leading) { if item.open { Button { Task { await act("complete") } } label: { Label("Done", systemImage: "checkmark") }.tint(.green) } }
        .swipeActions(edge: .trailing) { if item.open { Button { Task { await act("snooze", ["for": "2h"]) } } label: { Label("Snooze 2h", systemImage: "clock") }.tint(.orange)
            Button { Task { await act("snooze", ["for": "tomorrow"]) } } label: { Label("Tomorrow", systemImage: "moon") }.tint(.indigo) } }
    }
    func act(_ what: String, _ body: [String: Any] = [:]) async {
        guard let api = app.api else { return }
        _ = await app.track { try await api.post("/items/\(item.id)/\(what)", body) }; Haptic.success(); changed()
    }
}

struct ItemDetailView: View {
    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss
    var id: String
    @State private var d: ItemDetail?
    @State private var workflows: [Workflow] = []
    @State private var promote = ""
    @State private var title = ""
    @State private var detail = ""
    @State private var assignee = ""
    @State private var requester = ""
    @State private var category = ""
    @State private var tags = ""
    @State private var priority = "normal"
    @State private var hasDue = false
    @State private var due = Date()
    @State private var progress = 0.0
    @State private var fieldText: [String: String] = [:]
    @State private var comment = ""
    @State private var confirmDelete = false
    @State private var importing = false
    @State private var linking = false

    var body: some View {
        List {
            if let d {
                Section {
                    TextField("Title", text: $title, axis: .vertical).font(.headline)
                    TextField("Details", text: $detail, axis: .vertical).lineLimit(2...10)
                }
                stageSection(d)
                Section("Progress") {
                    HStack { Slider(value: $progress, in: 0...100, step: 5) { editing in if !editing { Task { await patch(["progress": Int(progress)]) } } }.frame(minHeight: 44).disabled(!d.item.open); Text("\(Int(progress))%").monospacedDigit().frame(width: 48, alignment: .trailing) }
                    if !d.item.isTicket { Text("Partly done? Setting a percentage turns this task into a ticket. 100% finishes it.").font(.footnote).foregroundStyle(.secondary) }
                }
                Section("Details") {
                    Picker("Priority", selection: $priority) { ForEach(["low", "normal", "high", "urgent"], id: \.self) { Text($0.capitalized).tag($0) } }
                    Toggle("Due date", isOn: $hasDue)
                    if hasDue { DatePicker("Due", selection: $due) }
                    LabeledContent("Assigned to") { TextField("", text: $assignee).multilineTextAlignment(.trailing) }
                    LabeledContent("Requested by") { TextField("", text: $requester).multilineTextAlignment(.trailing) }
                    LabeledContent("Category") { TextField("", text: $category).multilineTextAlignment(.trailing) }
                    LabeledContent("Tags") { TextField("a, b, c", text: $tags).multilineTextAlignment(.trailing).textInputAutocapitalization(.never) }
                }
                if let w = d.workflow, !w.fields.isEmpty {
                    Section(w.name) { ForEach(w.fields) { f in fieldRow(f) } }
                }
                Section { Button { Task { await save() } } label: { Text("Save changes").frame(maxWidth: .infinity, minHeight: 44) }.buttonStyle(.glassProminent) }
                Section("Linked items") {
                    ForEach(d.links) { l in
                        NavigationLink { ItemDetailView(id: l.item.id) } label: { VStack(alignment: .leading) { Text("#\(l.item.number) \(l.item.title)"); Text(linkLabel(l)).font(.caption).foregroundStyle(.secondary) }.frame(minHeight: 44, alignment: .leading) }
                            .swipeActions { Button(role: .destructive) { Task { await unlink(l) } } label: { Label("Unlink", systemImage: "link.badge.minus") } }
                    }
                    Button { linking = true } label: { Label("Link an item", systemImage: "link").frame(minHeight: 44) }
                }
                Section("Attachments") {
                    ForEach(d.files) { f in
                        ShareFileRow(file: f, itemId: d.item.id)
                            .swipeActions { Button(role: .destructive) { Task { await removeFile(f) } } label: { Label("Remove", systemImage: "trash") } }
                    }
                    Button { importing = true } label: { Label("Attach a file", systemImage: "paperclip").frame(minHeight: 44) }
                }
                Section("Comments & history") {
                    HStack { TextField("Add a comment", text: $comment, axis: .vertical); Button { Task { await post() } } label: { Text("Post").frame(minWidth: 44, minHeight: 44) }.buttonStyle(.glass).disabled(comment.trimmingCharacters(in: .whitespaces).isEmpty) }
                    ForEach(d.events.reversed()) { e in
                        VStack(alignment: .leading, spacing: 2) {
                            Text("\(e.actor) · \(e.type.replacingOccurrences(of: "_", with: " ")) · \(e.at.shortTime)").font(.caption).foregroundStyle(.secondary)
                            if let b = e.data?["body"]?.string { Text(b) }
                            else if let t = e.data, case .object = t { Text(t.pretty).font(.footnote).foregroundStyle(.secondary).lineLimit(4) }
                        }
                    }
                }
                Section { Button(role: .destructive) { confirmDelete = true } label: { Text("Delete forever").frame(maxWidth: .infinity, minHeight: 44) } }
            } else { ProgressView().frame(maxWidth: .infinity) }
        }
        .groupedList()
        .navigationTitle(d.map { "\($0.item.isTicket ? "Ticket" : "Task") #\($0.item.number ?? 0)" } ?? "Item").inlineTitle()
        .toolbar {
            if let d {
                ToolbarItem(placement: .topBarTrailing) {
                    Menu {
                        if d.item.open { Button { Task { await act("complete") } } label: { Label("Mark done", systemImage: "checkmark") }; Button { Task { await act("drop") } } label: { Label("Drop", systemImage: "xmark.circle") } }
                        else { Button { Task { await act("reopen") } } label: { Label("Reopen", systemImage: "arrow.uturn.backward") } }
                    } label: { Image(systemName: "ellipsis.circle") }.accessibilityLabel("Actions")
                }
            }
        }
        .task { await load() }
        .refreshable { await load() }
        .confirmationDialog("Delete this item and its history and attachments?", isPresented: $confirmDelete, titleVisibility: .visible) {
            Button("Delete forever", role: .destructive) { Task { await remove() } }
        }
        .fileImporter(isPresented: $importing, allowedContentTypes: [.item]) { r in if case .success(let url) = r { Task { await attach(url) } } }
        .sheet(isPresented: $linking) { LinkPicker(itemId: id) { Task { await load() } } }
    }

    @ViewBuilder func stageSection(_ d: ItemDetail) -> some View {
        if d.item.isTicket, let w = d.workflow {
            Section("Stage") {
                Picker("Stage", selection: Binding(get: { d.item.stageId ?? "" }, set: { s in Task { await move(s, nil) } })) { ForEach(w.stages) { Text($0.label).tag($0.id) } }
                if workflows.count > 1 {
                    Picker("Workflow", selection: Binding(get: { w.id }, set: { p in if let t = workflows.first(where: { $0.id == p }), let first = t.stages.first { Task { await move(first.id, p) } } })) { ForEach(workflows) { Text($0.name).tag($0.id) } }
                }
            }
        } else if d.item.open, let w = workflows.first(where: { $0.id == promote }) ?? workflows.first {
            Section("Track it") {
                Menu { ForEach(w.stages) { s in Button(s.label) { Task { await move(s.id, w.id) } } } } label: { Label("Give it a stage (makes it a ticket)", systemImage: "ticket").frame(minHeight: 44) }
            }
        }
    }
    @ViewBuilder func fieldRow(_ f: FieldDef) -> some View {
        switch f.type {
        case "checkbox": Toggle(f.label, isOn: Binding(get: { fieldText[f.id] == "true" }, set: { fieldText[f.id] = $0 ? "true" : "false" }))
        case "select": Picker(f.label, selection: Binding(get: { fieldText[f.id] ?? "" }, set: { fieldText[f.id] = $0 })) { Text("—").tag(""); ForEach(f.options ?? [], id: \.self) { Text($0).tag($0) } }
        default: TextField(f.label, text: Binding(get: { fieldText[f.id] ?? "" }, set: { fieldText[f.id] = $0 })).keyboardType(f.type == "number" ? .decimalPad : .default)
        }
    }
    func linkLabel(_ l: ItemLink) -> String {
        switch l.kind { case "blocks": return l.direction == "out" ? "blocks" : "blocked by"; case "parent": return l.direction == "out" ? "part of" : "has part"; case "duplicates": return "duplicates"; default: return "related to" }
    }

    // MARK: data
    func fill(_ x: ItemDetail) {
        d = x; let it = x.item
        title = it.title; detail = it.detail ?? ""; assignee = it.assignee ?? ""; requester = it.requester ?? ""; category = it.category ?? ""; tags = (it.tags ?? []).joined(separator: ", ")
        priority = it.priority ?? "normal"; progress = Double(it.progress ?? 0)
        if let s = it.dueAt, let dt = s.isoDate { hasDue = true; due = dt } else { hasDue = false }
        var ft: [String: String] = [:]
        for f in x.workflow?.fields ?? [] { if let v = it.fields?[f.id] { ft[f.id] = v.pretty } }
        fieldText = ft
    }
    func load() async {
        guard let api = app.api else { return }
        if let x: ItemDetail = await app.track({ try await api.get("/items/\(id)") }) { fill(x) }
        if let w: WorkflowsReply = await app.track({ try await api.get("/pipelines") }) { workflows = w.pipelines; promote = w.promote ?? "" }
    }
    func patch(_ body: [String: Any]) async {
        guard let api = app.api else { return }
        if (await app.track({ try await api.post("/items/\(id)", body, method: "PATCH") })) != nil { Haptic.success(); await load() }
    }
    func save() async {
        var body: [String: Any] = ["title": title, "detail": detail, "priority": priority, "assignee": assignee, "requester": requester, "category": category,
                                   "tags": tags.split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }]
        body["dueAt"] = hasDue ? (due.isoString as Any) : NSNull()
        var fv: [String: Any] = [:]
        for f in d?.workflow?.fields ?? [] {
            let t = fieldText[f.id] ?? ""
            if f.type == "checkbox" { fv[f.id] = (t == "true") } else if t.isEmpty { fv[f.id] = NSNull() } else { fv[f.id] = t }
        }
        if !fv.isEmpty { body["fields"] = fv }
        await patch(body)
    }
    func move(_ stage: String, _ pipeline: String?) async {
        guard let api = app.api else { return }
        var b: [String: Any] = ["stageId": stage]; if let pipeline { b["pipelineId"] = pipeline }
        _ = await app.track { try await api.post("/items/\(id)/stage", b) }; Haptic.success(); await load()
    }
    func act(_ what: String) async { guard let api = app.api else { return }; _ = await app.track { try await api.post("/items/\(id)/\(what)") }; Haptic.success(); await load() }
    func post() async {
        guard let api = app.api else { return }
        if await app.track({ try await api.post("/items/\(id)/comments", ["body": comment]) }) != nil { comment = ""; await load() }
    }
    func unlink(_ l: ItemLink) async {
        guard let api = app.api else { return }
        let (a, b) = l.direction == "out" ? (id, l.item.id) : (l.item.id, id)
        _ = await app.track { try await api.post("/items/\(a)/links", ["otherId": b, "kind": l.kind], method: "DELETE") }; await load()
    }
    func attach(_ url: URL) async {
        guard let api = app.api else { return }
        let ok = url.startAccessingSecurityScopedResource(); defer { if ok { url.stopAccessingSecurityScopedResource() } }
        guard let data = try? Data(contentsOf: url) else { return }
        let mime = UTType(filenameExtension: url.pathExtension)?.preferredMIMEType ?? "application/octet-stream"
        _ = await app.track { try await api.attach("/items/\(id)/files", name: url.lastPathComponent, mime: mime, data: data) }; Haptic.success(); await load()
    }
    func removeFile(_ f: ItemFile) async { guard let api = app.api else { return }; try? await api.delete("/items/\(id)/files/\(f.id)"); await load() }
    func remove() async { guard let api = app.api else { return }; if (await app.track({ try await api.post("/items/\(id)", [:], method: "DELETE") })) != nil { dismiss() } }
}

/// An attachment: tap to download and preview or share it.
struct ShareFileRow: View {
    @Environment(AppModel.self) private var app
    var file: ItemFile
    var itemId: String
    @State private var url: URL?
    @State private var busy = false
    var body: some View {
        HStack {
            Image(systemName: file.mime.hasPrefix("image/") ? "photo" : "doc")
            VStack(alignment: .leading) { Text(file.name).lineLimit(1); Text(ByteCountFormatter.string(fromByteCount: Int64(file.size), countStyle: .file)).font(.caption).foregroundStyle(.secondary) }
            Spacer()
            if busy { ProgressView() } else if let url { ShareLink(item: url) { Image(systemName: "square.and.arrow.up").frame(width: 44, height: 44) } }
            else { Button { Task { await fetch() } } label: { Image(systemName: "arrow.down.circle").frame(width: 44, height: 44) }.accessibilityLabel("Download \(file.name)") }
        }.frame(minHeight: 44)
    }
    func fetch() async {
        guard let api = app.api else { return }
        busy = true; defer { busy = false }
        guard let data = await app.track({ try await api.bytes("/items/\(itemId)/files/\(file.id)", [:]) }) else { return }
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("item-\(itemId)-\(file.id)", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let f = dir.appendingPathComponent(file.name); if (try? data.write(to: f)) != nil { url = f }
    }
}

struct LinkPicker: View {
    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss
    var itemId: String
    var done: () -> Void
    @State private var q = ""
    @State private var results: [Item] = []
    @State private var kind = "related"
    var body: some View {
        NavigationStack {
            List {
                Picker("Relationship", selection: $kind) { Text("Related to").tag("related"); Text("Blocks").tag("blocks"); Text("Duplicates").tag("duplicates"); Text("Part of").tag("parent") }
                ForEach(results.filter { $0.id != itemId }) { r in
                    Button { Task { await link(r) } } label: { Text("#\(r.number ?? 0) \(r.title)").frame(maxWidth: .infinity, minHeight: 44, alignment: .leading) }
                }
            }
            .groupedList().navigationTitle("Link an item").inlineTitle()
            .searchable(text: $q).onChange(of: q) { Task { await find() } }
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } } }
            .task { await find() }
        }
    }
    func find() async {
        guard let api = app.api else { return }
        if let r: ItemsReply = await app.track({ try await api.get("/items", ["state": "all", "limit": "20", "q": q]) }) { results = r.items }
    }
    func link(_ r: Item) async {
        guard let api = app.api else { return }
        if await app.track({ try await api.post("/items/\(itemId)/links", ["otherId": r.id, "kind": kind]) }) != nil { Haptic.success(); done(); dismiss() }
    }
}

struct NewItemSheet: View {
    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss
    var created: () -> Void
    @State private var title = ""
    @State private var desc = ""
    @State private var priority = "normal"
    @State private var ticket = false
    @State private var workflow = ""
    @State private var workflows: [Workflow] = []
    @State private var error: String?
    var body: some View {
        NavigationStack {
            Form {
                Picker("Type", selection: $ticket) { Text("Task").tag(false); Text("Ticket").tag(true) }.pickerStyle(.segmented)
                if ticket && workflows.count > 1 { Picker("Workflow", selection: $workflow) { ForEach(workflows) { Text($0.name).tag($0.id) } } }
                TextField("Title", text: $title)
                TextField("Details", text: $desc, axis: .vertical).lineLimit(3...8)
                Picker("Priority", selection: $priority) { ForEach(["low", "normal", "high", "urgent"], id: \.self) { Text($0.capitalized).tag($0) } }
                if let error { Text(error).foregroundStyle(.red) }
            }
            .navigationTitle("New item").inlineTitle()
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) { Button("Create") { Task { await create() } }.disabled(title.trimmingCharacters(in: .whitespaces).isEmpty) }
            }
            .task { if let w: WorkflowsReply = try? await app.api?.get("/pipelines") { workflows = w.pipelines; workflow = w.pipelines.first(where: \.isDefault)?.id ?? "" } }
        }
    }
    func create() async {
        guard let api = app.api else { return }
        var b: [String: Any] = ["title": title, "detail": desc, "priority": priority, "kind": ticket ? "ticket" : "task"]
        if ticket && !workflow.isEmpty { b["pipelineId"] = workflow }
        do { _ = try await api.post("/items", b); Haptic.success(); created(); dismiss() } catch { self.error = error.localizedDescription }
    }
}
