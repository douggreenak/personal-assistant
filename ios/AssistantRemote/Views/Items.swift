import SwiftUI
import UniformTypeIdentifiers

/// What a tile on Home asks the Items tab to show.
struct ItemsRequest: Equatable { let id = UUID(); var kind: String }

enum DueFilter: String, CaseIterable {
    case any = "Any time", overdue = "Overdue", today = "Today", week = "Next 7 days"
    func matches(_ i: Item) -> Bool {
        if self == .any { return true }
        guard let d = i.due else { return false }
        let cal = Calendar.current, start = cal.startOfDay(for: Date())
        switch self {
        case .any: return true
        case .overdue: return i.overdue
        case .today: return cal.isDateInToday(d)
        case .week: return d >= start && d < cal.date(byAdding: .day, value: 8, to: start)!
        }
    }
}
enum ItemSort: String, CaseIterable {
    case due = "Due date", newest = "Newest", priority = "Priority", title = "A to Z"
    private static let rank = ["urgent": 0, "high": 1, "normal": 2, "low": 3]
    func before(_ a: Item, _ b: Item) -> Bool {
        switch self {
        case .due: if a.due != b.due { return (a.due ?? .distantFuture) < (b.due ?? .distantFuture) }; return ItemSort.newest.before(a, b)
        case .newest: return (a.createdAt ?? "") > (b.createdAt ?? "")
        case .priority: let x = Self.rank[a.priority ?? "normal"] ?? 2, y = Self.rank[b.priority ?? "normal"] ?? 2; return x != y ? x < y : ItemSort.due.before(a, b)
        case .title: return a.title.localizedCaseInsensitiveCompare(b.title) == .orderedAscending
        }
    }
}

/// Tasks and tickets in one list. Tap a row to open the item's page.
struct ItemsView: View {
    @Environment(AppModel.self) private var app
    @Environment(\.scenePhase) private var phase
    @State private var items: [Item] = []
    @AppStorage("items.state") private var state = "open"
    @AppStorage("items.kind") private var kind = ""
    @AppStorage("items.due") private var due = DueFilter.any
    @AppStorage("items.sort") private var sort = ItemSort.due
    @State private var tag = ""
    @State private var who = ""
    @State private var search = ""
    @State private var quick = ""
    @State private var adding = false
    @State private var showNew = false
    @State private var loaded = ""
    @State private var path = NavigationPath()

    // "Tasks" includes reminders: they are shown as tasks everywhere.
    private var base: [Item] { items.filter { kind.isEmpty || $0.isTicket == (kind == "ticket") } }
    private var tags: [String] { Set(base.flatMap { $0.tags ?? [] }).sorted() }
    private var people: [String] { Set(base.compactMap(\.assignee).filter { !$0.isEmpty }).sorted() }
    private var shown: [Item] {
        let q = search.lowercased().trimmingCharacters(in: .whitespaces)
        return base.filter { i in
            (q.isEmpty || "#\(i.number ?? 0) \(i.title) \(i.detail ?? "") \(i.assignee ?? "") \((i.tags ?? []).joined(separator: " "))".lowercased().contains(q))
                && due.matches(i) && (tag.isEmpty || (i.tags ?? []).contains(tag)) && (who.isEmpty || i.assignee == who)
        }.sorted(by: sort.before)
    }
    private var filtered: Bool { !search.isEmpty || due != .any || !tag.isEmpty || !who.isEmpty }

    var body: some View {
        NavigationStack(path: $path) {
            List {
                OfflineSection { await load() }
                Section {
                    HStack {
                        TextField("Quick add a task", text: $quick).submitLabel(.done).onSubmit { Task { await quickAdd() } }
                        if adding { ProgressView() } else if !quick.isEmpty { Button("Add") { Task { await quickAdd() } }.buttonStyle(.borderless) }
                    }.frame(minHeight: 32)
                }
                Section {
                    Picker("State", selection: $state) { Text("Open").tag("open"); Text("Done").tag("done"); Text("Dropped").tag("dropped"); Text("All").tag("all") }
                        .pickerStyle(.segmented).listRowBackground(Color.clear).listRowInsets(.init()).listRowSeparator(.hidden)
                    Picker("Type", selection: $kind) { Text("Everything").tag(""); Text("Tickets").tag("ticket"); Text("Tasks").tag("task") }
                        .pickerStyle(.segmented).listRowBackground(Color.clear).listRowInsets(.init(top: 8, leading: 0, bottom: 0, trailing: 0)).listRowSeparator(.hidden)
                    ChipPicker(label: "Due", options: DueFilter.allCases.map { ($0, $0.rawValue) }, selection: $due)
                }
                Section {
                    if loaded != state { LoadingRow { await load() } }
                    else if shown.isEmpty {
                        ContentUnavailableView { Label("Nothing here", systemImage: "checklist") } description: { Text(filtered ? "No items match those filters." : "Nothing in this view yet.") } actions: { if filtered { Button("Clear filters") { search = ""; due = .any; tag = ""; who = "" } } }
                    } else { ForEach(shown) { it in ItemRow(item: it) { Task { await load() } } } }
                } header: { if loaded == state, !items.isEmpty { Text("\(shown.count) of \(items.count)").textCase(nil) } }
            }
            .groupedList().listSectionSpacing(.compact)
            .navigationTitle("Items")
            .navigationDestination(for: ItemRef.self) { ItemDetailView(id: $0.id) }
            .searchable(text: $search, prompt: "Filter by title, number, tag…")
            .refreshable { await load() }
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Menu {
                        Picker("Sort by", selection: $sort) { ForEach(ItemSort.allCases, id: \.self) { Text($0.rawValue).tag($0) } }
                        if !tags.isEmpty { Picker("Tag", selection: $tag) { Text("Any tag").tag(""); ForEach(tags, id: \.self) { Text("#" + $0).tag($0) } }.pickerStyle(.menu) }
                        if !people.isEmpty { Picker("Assigned to", selection: $who) { Text("Anyone").tag(""); ForEach(people, id: \.self) { Text($0).tag($0) } }.pickerStyle(.menu) }
                    } label: { Image(systemName: tag.isEmpty && who.isEmpty ? "line.3.horizontal.decrease" : "line.3.horizontal.decrease.circle.fill") }.accessibilityLabel("Sort and filter")
                }
                ToolbarItem(placement: .topBarTrailing) { Button { showNew = true } label: { Image(systemName: "plus") }.accessibilityLabel("New item") }
            }
            .task(id: "\(state)|\(phase == .active)") { guard phase == .active else { return }; while !Task.isCancelled { await load(); try? await Task.sleep(for: .seconds(30)) } }
            .onChange(of: app.itemsRequest, initial: true) { _, r in
                guard let r else { return }
                state = "open"; kind = r.kind; due = .any; tag = ""; who = ""; search = ""; path = NavigationPath(); app.itemsRequest = nil
            }
            .onChange(of: tags) { _, t in if !tag.isEmpty, !t.contains(tag) { tag = "" } }
            .onChange(of: people) { _, p in if !who.isEmpty, !p.contains(who) { who = "" } }
            .sheet(isPresented: $showNew) { NewItemSheet { created in Task { await load() }; if let created { path.append(ItemRef(id: created.id)) } }.notices(app) }
        }
    }
    struct ItemRef: Hashable { var id: String }
    func load() async {
        guard let api = app.api else { return }
        let want = state
        if let r: ItemsReply = await app.track({ try await api.get("/items", ["state": want, "limit": "500"]) }), want == state { items = r.items; loaded = want }
    }
    func quickAdd() async {
        guard let api = app.api, !adding else { return }
        let t = quick.trimmingCharacters(in: .whitespaces); guard !t.isEmpty else { return }
        adding = true; defer { adding = false }
        if await app.act("Added", { try await api.post("/items", ["kind": "task", "title": t]) }) != nil { quick = ""; await load() }   // kept when it failed
    }
}

/// One row (used on Home and in the list): taps open the item, swipes and a long press act on it.
struct ItemRow: View {
    @Environment(AppModel.self) private var app
    var item: Item
    var changed: () -> Void
    @State private var confirmDrop = false
    private static let snoozes = [("30m", "30 minutes"), ("2h", "2 hours"), ("tomorrow", "Tomorrow")]
    private var isReminder: Bool { item.kind == "reminder" }
    var body: some View {
        NavigationLink { ItemDetailView(id: item.id) } label: {
            VStack(alignment: .leading, spacing: 5) {
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    if let n = item.number { Text("#\(n)").font(.caption.monospaced()).foregroundStyle(.secondary) }
                    Text(item.title).lineLimit(2).strikethrough(!item.open).foregroundStyle(item.open ? .primary : .secondary)
                }
                if let d = item.due { Label((item.overdue ? "Overdue · " : "") + d.formatted(.relative(presentation: .named)) + " · " + d.formatted(.dateTime.month(.abbreviated).day().hour().minute()), systemImage: "calendar").font(.caption).foregroundStyle(item.overdue ? .red : .secondary).lineLimit(1) }
                if hasMeta {
                    HStack(spacing: 8) {
                        if item.isTicket { Chip(text: item.stageLabel ?? "Ticket", color: .brand) }
                        if let p = item.priority, p == "high" || p == "urgent" { Chip(text: p, color: p == "urgent" ? .red : .orange) }
                        if let p = item.progress, p > 0, p < 100 { Label("\(p)%", systemImage: "chart.pie").font(.caption) }
                        if let a = item.assignee, !a.isEmpty { Label(a, systemImage: "person").font(.caption).lineLimit(1) }
                        if item.open, let n = item.nagCount, n > 0 { Chip(text: "nagged \(n)×", color: .orange) }
                    }.foregroundStyle(.secondary)
                }
                if let s = item.snoozed { Label("Snoozed until \(s.formatted(date: .abbreviated, time: .shortened))", systemImage: "moon.zzz").font(.caption).foregroundStyle(.orange) }
                if let t = item.tags, !t.isEmpty { Text(t.map { "#\($0)" }.joined(separator: " ")).font(.caption).foregroundStyle(.secondary).lineLimit(1) }
            }.labelStyle(TightLabel()).frame(minHeight: 44, alignment: .leading)
            .alignmentGuide(.listRowSeparatorLeading) { _ in 0 }
        }
        .swipeActions(edge: .leading) { if item.open { Button { Task { await act("complete", "Done") } } label: { Label("Done", systemImage: "checkmark") }.tint(.green) } }
        .swipeActions(edge: .trailing, allowsFullSwipe: false) {
            if item.open {
                Button { confirmDrop = true } label: { Label("Drop", systemImage: "xmark") }.tint(.red)
                if isReminder { Button { Task { await act("snooze", "Snoozed for 2 hours", ["for": "2h"]) } } label: { Label("Snooze 2h", systemImage: "clock") }.tint(.orange) }
            }
        }
        .contextMenu {
            if item.open {
                Button { Task { await act("complete", "Done") } } label: { Label("Mark done", systemImage: "checkmark") }
                if isReminder {
                    Button { Task { await act("ack", "Acknowledged") } } label: { Label("Acknowledge", systemImage: "hand.thumbsup") }
                    Menu { ForEach(Self.snoozes, id: \.0) { v, l in Button(l) { Task { await act("snooze", "Snoozed", ["for": v]) } } } } label: { Label("Snooze", systemImage: "clock") }
                }
                Button(role: .destructive) { confirmDrop = true } label: { Label("Drop", systemImage: "xmark.circle") }
            } else { Button { Task { await act("reopen", "Reopened") } } label: { Label("Reopen", systemImage: "arrow.uturn.backward") } }
        }
        .confirmationDialog("Drop this item?", isPresented: $confirmDrop, titleVisibility: .visible) { Button("Drop", role: .destructive) { Task { await act("drop", "Dropped") } } } message: { Text(item.title) }
    }
    private var hasMeta: Bool { item.isTicket || ["high", "urgent"].contains(item.priority ?? "") || (1..<100).contains(item.progress ?? 0) || !(item.assignee ?? "").isEmpty || (item.nagCount ?? 0) > 0 }
    func act(_ what: String, _ done: String, _ body: [String: Any] = [:]) async {
        guard let api = app.api else { return }
        if await app.act(done, { try await api.post("/items/\(item.id)/\(what)", body) }) != nil { changed() }
    }
}

/// What can be edited on an item's page. Kept apart from the item itself so a reload can tell edits from old values.
struct ItemDraft: Equatable {
    var title = "", detail = "", priority = "normal", assignee = "", requester = "", category = "", tags = ""
    var due: Date?
    var fields: [String: String] = [:]
    init() {}
    init(_ d: ItemDetail) {
        let it = d.item
        title = it.title; detail = it.detail ?? ""; priority = it.priority ?? "normal"; assignee = it.assignee ?? ""; requester = it.requester ?? ""; category = it.category ?? ""
        tags = (it.tags ?? []).joined(separator: ", "); due = it.due
        for f in d.workflow?.fields ?? [] { let v = it.fields?[f.id]; fields[f.id] = v == nil || v == .null ? "" : v!.pretty }
    }
    /// Takes the server's newer values, except where this draft was edited since `old`.
    func rebased(from old: ItemDraft, to new: ItemDraft) -> ItemDraft {
        var out = new
        for k in [\ItemDraft.title, \.detail, \.priority, \.assignee, \.requester, \.category, \.tags] where self[keyPath: k] != old[keyPath: k] { out[keyPath: k] = self[keyPath: k] }
        if due != old.due { out.due = due }
        for (k, v) in fields where new.fields[k] != nil && v != old.fields[k] { out.fields[k] = v }
        return out
    }
    /// Only what differs from `old`, in the form the server takes.
    func changes(from old: ItemDraft, fields defs: [FieldDef]) -> [String: Any] {
        var b: [String: Any] = [:]
        for (name, k) in [("title", \ItemDraft.title), ("detail", \.detail), ("priority", \.priority), ("assignee", \.assignee), ("requester", \.requester), ("category", \.category)] where self[keyPath: k] != old[keyPath: k] { b[name] = self[keyPath: k] }
        if tags != old.tags { b["tags"] = tags.split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty } }
        if due != old.due { b["dueAt"] = due.map { $0.isoString as Any } ?? NSNull() }
        var f: [String: Any] = [:]
        for d in defs { let v = fields[d.id] ?? ""; if v != old.fields[d.id] ?? "" { if d.type == "checkbox" { f[d.id] = v == "true" } else if v.isEmpty { f[d.id] = NSNull() } else { f[d.id] = v } } }
        if !f.isEmpty { b["fields"] = f }
        return b
    }
}

struct ItemDetailView: View {
    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss
    var id: String
    @State private var d: ItemDetail?
    @State private var workflows: [Workflow] = []
    @State private var promote = ""
    @State private var draft = ItemDraft()
    @State private var saved = ItemDraft()
    @State private var progress = 0.0
    @State private var saving = false
    @State private var confirmLeave = false
    private var dirty: Bool { d != nil && draft != saved }
    @State private var comment = ""
    @State private var confirmDelete = false
    @State private var importing = false
    @State private var linking = false

    var body: some View {
        List {
            if let d {
                Section {
                    TextField("Title", text: $draft.title, axis: .vertical).font(.headline)
                    TextField("Details", text: $draft.detail, axis: .vertical).lineLimit(2...10)
                }
                stageSection(d)
                Section("Progress") {
                    HStack { Slider(value: $progress, in: 0...100, step: 5) { editing in if !editing { Task { await patch(["progress": Int(progress)]) } } }.frame(minHeight: 44).disabled(!d.item.open); Text("\(Int(progress))%").monospacedDigit().frame(width: 48, alignment: .trailing) }
                    if !d.item.isTicket { Text("Partly done? Setting a percentage turns this task into a ticket. 100% finishes it.").font(.footnote).foregroundStyle(.secondary) }
                }
                Section("Details") {
                    Picker("Priority", selection: $draft.priority) { ForEach(["low", "normal", "high", "urgent"], id: \.self) { Text($0.capitalized).tag($0) } }
                    DueField(due: $draft.due)
                    LabeledContent("Assigned to") { TextField("", text: $draft.assignee).multilineTextAlignment(.trailing) }
                    LabeledContent("Requested by") { TextField("", text: $draft.requester).multilineTextAlignment(.trailing) }
                    LabeledContent("Category") { TextField("", text: $draft.category).multilineTextAlignment(.trailing) }
                    LabeledContent("Tags") { TextField("a, b, c", text: $draft.tags).multilineTextAlignment(.trailing).textInputAutocapitalization(.never) }
                }
                if let w = d.workflow, !w.fields.isEmpty {
                    Section(w.name) { ForEach(w.fields) { f in fieldRow(f) } }
                }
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
                    HStack { TextField("Add a comment", text: $comment, axis: .vertical).accessibilityIdentifier("comment"); Button { Task { await post() } } label: { Text("Post").frame(minWidth: 44, minHeight: 44) }.buttonStyle(.glass).disabled(comment.trimmingCharacters(in: .whitespaces).isEmpty) }
                    ForEach(d.events.reversed()) { e in
                        VStack(alignment: .leading, spacing: 2) {
                            Text("\(e.actor) · \(e.type.replacingOccurrences(of: "_", with: " ")) · \(e.at.shortTime)").font(.caption).foregroundStyle(.secondary)
                            if let b = e.data?["body"]?.string { Text(b) }
                            else if let t = e.data, case .object = t { Text(t.pretty).font(.footnote).foregroundStyle(.secondary).lineLimit(4) }
                        }
                    }
                }
                Section { Button(role: .destructive) { confirmDelete = true } label: { Text("Delete forever").frame(maxWidth: .infinity, minHeight: 44) } }
            } else { LoadingRow { await load() } }
        }
        .groupedList()
        .navigationTitle(d.map { "\($0.item.isTicket ? "Ticket" : "Task") #\($0.item.number ?? 0)" } ?? "Item").inlineTitle()
        .navigationBarBackButtonHidden(dirty)
        .scrollDismissesKeyboard(.interactively)
        .safeAreaInset(edge: .bottom) {
            if dirty {
                HStack {
                    Text("Unsaved changes").font(.subheadline); Spacer()
                    Button("Discard") { draft = saved }.buttonStyle(.glass)
                    Button { Task { await save() } } label: { if saving { ProgressView() } else { Text("Save") } }.buttonStyle(.glassProminent).disabled(saving || draft.title.trimmingCharacters(in: .whitespaces).isEmpty)
                }.padding(.horizontal, 16).padding(.vertical, 10).glassCard(26).padding(.horizontal, 12).padding(.bottom, 6)
            }
        }
        .confirmationDialog("Leave without saving?", isPresented: $confirmLeave, titleVisibility: .visible) {
            Button("Save and leave") { Task { if await save() { dismiss() } } }
            Button("Discard changes", role: .destructive) { draft = saved; dismiss() }
        }
        .toolbar {
            if dirty { ToolbarItem(placement: .topBarLeading) { Button { confirmLeave = true } label: { Image(systemName: "chevron.backward") }.accessibilityLabel("Back") } }
            if let d {
                ToolbarItem(placement: .topBarTrailing) {
                    Menu {
                        if d.item.open && d.item.kind == "reminder" {
                            Button { Task { await act("ack", "Acknowledged") } } label: { Label("Acknowledge", systemImage: "hand.thumbsup") }
                            Menu { ForEach([("30m", "30 minutes"), ("2h", "2 hours"), ("tomorrow", "Tomorrow")], id: \.0) { v, l in Button(l) { Task { await act("snooze", "Snoozed", ["for": v]) } } } } label: { Label("Snooze", systemImage: "clock") }
                        }
                        if d.item.open { Button { Task { await act("complete", "Done") } } label: { Label("Mark done", systemImage: "checkmark") }; Button { Task { await act("drop", "Dropped") } } label: { Label("Drop", systemImage: "xmark.circle") } }
                        else { Button { Task { await act("reopen", "Reopened") } } label: { Label("Reopen", systemImage: "arrow.uturn.backward") } }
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
        .sheet(isPresented: $linking) { LinkPicker(itemId: id) { Task { await load() } }.notices(app) }
    }

    @ViewBuilder func stageSection(_ d: ItemDetail) -> some View {
        if d.item.isTicket, let w = d.workflow {
            Section("Stage") {
                StageTracker(stages: w.stages, current: d.item.stageId)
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
        case "checkbox": Toggle(f.label, isOn: Binding(get: { draft.fields[f.id] == "true" }, set: { draft.fields[f.id] = $0 ? "true" : "false" }))
        case "select": Picker(f.label, selection: Binding(get: { draft.fields[f.id] ?? "" }, set: { draft.fields[f.id] = $0 })) { Text("—").tag(""); ForEach(f.options ?? [], id: \.self) { Text($0).tag($0) } }
        case "date": DueField(label: f.label, due: Binding(get: { Self.day.date(from: draft.fields[f.id] ?? "") }, set: { draft.fields[f.id] = $0.map(Self.day.string) ?? "" }), dateOnly: true)
        default: LabeledContent(f.label) { TextField("", text: Binding(get: { draft.fields[f.id] ?? "" }, set: { draft.fields[f.id] = $0 })).multilineTextAlignment(.trailing).keyboardType(f.type == "number" ? .numbersAndPunctuation : .default) }
        }
    }
    func linkLabel(_ l: ItemLink) -> String {
        switch l.kind { case "blocks": return l.direction == "out" ? "blocks" : "blocked by"; case "parent": return l.direction == "out" ? "part of" : "has part"; case "duplicates": return "duplicates"; default: return "related to" }
    }

    // MARK: data
    static let day: DateFormatter = { let f = DateFormatter(); f.locale = Locale(identifier: "en_US_POSIX"); f.dateFormat = "yyyy-MM-dd"; return f }()
    /// Shows newer data from the server without losing what is being edited.
    func fill(_ x: ItemDetail) {
        let new = ItemDraft(x)
        draft = d == nil ? new : draft.rebased(from: saved, to: new)
        saved = new; d = x; progress = Double(x.item.progress ?? 0)
    }
    func load() async {
        guard let api = app.api else { return }
        if let x: ItemDetail = await app.track({ try await api.get("/items/\(id)") }) { fill(x) }
        if let w: WorkflowsReply = await app.track({ try await api.get("/pipelines") }) { workflows = w.pipelines; promote = w.promote ?? "" }
    }
    @discardableResult func patch(_ body: [String: Any], _ done: String? = nil) async -> Bool {
        guard let api = app.api else { return false }
        let ok = await app.act(done, { try await api.post("/items/\(id)", body, method: "PATCH") }) != nil
        await load(); return ok
    }
    @discardableResult func save() async -> Bool {
        let body = draft.changes(from: saved, fields: d?.workflow?.fields ?? [])
        guard let api = app.api, !body.isEmpty, !saving else { return true }
        saving = true; defer { saving = false }
        let sent = draft
        guard await app.act("Saved", { try await api.post("/items/\(id)", body, method: "PATCH") }) != nil else { return false }
        saved = sent; await load(); return true
    }
    func move(_ stage: String, _ pipeline: String?) async {
        guard let api = app.api else { return }
        var b: [String: Any] = ["stageId": stage]; if let pipeline { b["pipelineId"] = pipeline }
        _ = await app.act(nil) { try await api.post("/items/\(id)/stage", b) }; await load()
    }
    func act(_ what: String, _ done: String, _ body: [String: Any] = [:]) async { guard let api = app.api else { return }; _ = await app.act(done) { try await api.post("/items/\(id)/\(what)", body) }; await load() }
    func post() async {
        guard let api = app.api else { return }
        if await app.act(nil, { try await api.post("/items/\(id)/comments", ["body": comment]) }) != nil { comment = ""; await load() }
    }
    func unlink(_ l: ItemLink) async {
        guard let api = app.api else { return }
        let (a, b) = l.direction == "out" ? (id, l.item.id) : (l.item.id, id)
        _ = await app.act("Unlinked") { try await api.post("/items/\(a)/links", ["otherId": b, "kind": l.kind], method: "DELETE") }; await load()
    }
    func attach(_ url: URL) async {
        guard let api = app.api else { return }
        let ok = url.startAccessingSecurityScopedResource(); defer { if ok { url.stopAccessingSecurityScopedResource() } }
        guard let data = try? Data(contentsOf: url) else { app.fail("Couldn't read that file."); return }
        guard data.count <= 25 * 1024 * 1024 else { app.fail("Files can be up to 25 MB."); return }
        let mime = UTType(filenameExtension: url.pathExtension)?.preferredMIMEType ?? "application/octet-stream"
        _ = await app.act("Attached") { try await api.attach("/items/\(id)/files", name: url.lastPathComponent, mime: mime, data: data) }; await load()
    }
    func removeFile(_ f: ItemFile) async { guard let api = app.api else { return }; _ = await app.act("Removed") { try await api.delete("/items/\(id)/files/\(f.id)") }; await load() }
    func remove() async { guard let api = app.api else { return }; if await app.act("Deleted", { try await api.delete("/items/\(id)") }) != nil { dismiss() } }
}

/// The stages in order, with the ones already passed filled in.
struct StageTracker: View {
    var stages: [Stage]
    var current: String?
    var body: some View {
        let at = stages.firstIndex { $0.id == current } ?? -1
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 4) { ForEach(Array(stages.enumerated()), id: \.offset) { i, _ in Capsule().fill(i <= at ? Color.brand : Color.primary.opacity(0.12)).frame(height: 6) } }
            HStack { Text(at >= 0 ? stages[at].label : "No stage").font(.subheadline.weight(.semibold)); Spacer(); Text("\(at + 1) of \(stages.count)").font(.caption).foregroundStyle(.secondary) }
        }.padding(.vertical, 4).accessibilityElement(children: .combine)
    }
}

/// A date that can also be "none".
struct DueField: View {
    var label = "Due"
    @Binding var due: Date?
    var dateOnly = false
    private static var suggestion: Date { Calendar.current.date(bySettingHour: 9, minute: 0, second: 0, of: Date().addingTimeInterval(86400)) ?? Date() }
    var body: some View {
        Toggle(dateOnly ? label : "Due date", isOn: Binding(get: { due != nil }, set: { due = $0 ? Self.suggestion : nil }))
        if due != nil { DatePicker(dateOnly ? "Date" : label, selection: Binding(get: { due ?? Date() }, set: { due = $0 }), displayedComponents: dateOnly ? .date : [.date, .hourAndMinute]) }
    }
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
            else { Button { Task { await fetch() } } label: { Image(systemName: "arrow.down.circle").frame(width: 44, height: 44) }.buttonStyle(.borderless).accessibilityLabel("Download \(file.name)") }
        }.frame(minHeight: 44)
    }
    func fetch() async {
        guard let api = app.api else { return }
        busy = true; defer { busy = false }
        guard let data = await app.act(nil, { try await api.bytes("/items/\(itemId)/files/\(file.id)", [:]) }) else { return }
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
            .searchable(text: $q)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } } }
            .task(id: q) { await find() }
        }
    }
    func find() async {
        guard let api = app.api else { return }
        try? await Task.sleep(for: .milliseconds(q.isEmpty ? 0 : 250)); if Task.isCancelled { return }
        if let r: ItemsReply = await app.track({ try await api.get("/items", ["state": "all", "limit": "20", "q": q]) }), !Task.isCancelled { results = r.items }
    }
    func link(_ r: Item) async {
        guard let api = app.api else { return }
        if await app.act("Linked", { try await api.post("/items/\(itemId)/links", ["otherId": r.id, "kind": kind]) }) != nil { done(); dismiss() }
    }
}

struct NewItemSheet: View {
    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss
    var created: (Item?) -> Void
    @State private var title = ""
    @State private var desc = ""
    @State private var priority = "normal"
    @State private var ticket = false
    @State private var due: Date?
    @State private var busy = false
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
                DueField(due: $due)
                if let error { Text(error).foregroundStyle(.red) }
            }
            .navigationTitle("New item").inlineTitle()
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) { Button("Create") { Task { await create() } }.disabled(busy || title.trimmingCharacters(in: .whitespaces).isEmpty) }
            }
            .task { if let w: WorkflowsReply = try? await app.api?.get("/pipelines") { workflows = w.pipelines; workflow = w.pipelines.first(where: \.isDefault)?.id ?? "" } }
        }
    }
    func create() async {
        guard let api = app.api else { return }
        var b: [String: Any] = ["title": title, "detail": desc, "priority": priority, "kind": ticket ? "ticket" : "task"]
        if ticket && !workflow.isEmpty { b["pipelineId"] = workflow }
        if let due { b["dueAt"] = due.isoString }
        struct R: Decodable { var item: Item? }
        busy = true; defer { busy = false }
        do { let r = try await api.post("/items", b, as: R.self); Haptic.success(); created(r.item); dismiss() } catch { self.error = error.localizedDescription }
    }
}
