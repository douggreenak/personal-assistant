import SwiftUI

/// The stages a ticket moves through, and the extra fields it carries.
struct WorkflowsView: View {
    @Environment(AppModel.self) private var app
    @State private var list: [Workflow] = []
    @State private var promote = ""
    @State private var loaded = false
    @State private var editing: WorkflowDraft?
    @State private var deleting: Workflow?
    var body: some View {
        List {
            Section {
                if !loaded { LoadingRow { await load() } }
                ForEach(list) { w in
                    HStack {
                        Button { editing = WorkflowDraft(w) } label: {
                            VStack(alignment: .leading, spacing: 5) {
                                Text(w.name).font(.headline)
                                Text(w.stages.map(\.label).joined(separator: " → ")).font(.caption).foregroundStyle(.secondary)
                                if !w.fields.isEmpty { Text("Fields: " + w.fields.map(\.label).joined(separator: ", ")).font(.caption).foregroundStyle(.secondary) }
                                if w.isDefault { Chip(text: "default for tickets", color: .green) }
                                if w.id == promote { Chip(text: "used when a task becomes a ticket", color: .brand) }
                            }.frame(maxWidth: .infinity, alignment: .leading).contentShape(.rect)
                        }.buttonStyle(.plain)
                        Menu {
                            Button { editing = WorkflowDraft(w) } label: { Label("Edit", systemImage: "pencil") }
                            if !w.isDefault { Button { Task { await run("Default changed") { try await $0.post("/pipelines/\(w.id)/default") } } } label: { Label("Make default for tickets", systemImage: "star") } }
                            if w.id != promote { Button { Task { await run("Tasks will use this") { try await $0.post("/pipelines/promote", ["id": w.id], method: "PUT") } } } label: { Label("Use for tasks", systemImage: "arrow.up.right.square") } }
                            if !w.isDefault && w.id != promote { Button(role: .destructive) { deleting = w } label: { Label("Delete", systemImage: "trash") } }
                        } label: { Image(systemName: "ellipsis.circle").frame(width: 44, height: 44) }.accessibilityLabel("Actions for \(w.name)")
                    }
                }
            } footer: { Text("A task that gets a stage, or is partly done, becomes a ticket in the workflow used for tasks.") }
        }
        .groupedList().navigationTitle("Workflows").inlineTitle()
        .toolbar { ToolbarItem(placement: .topBarTrailing) { Button { editing = WorkflowDraft() } label: { Image(systemName: "plus") }.accessibilityLabel("New workflow") } }
        .task { await load() }.refreshable { await load() }
        .sheet(item: $editing) { w in WorkflowEditor(draft: w) { await load() }.notices(app).interactiveDismissDisabled() }
        .confirmationDialog("Delete this workflow?", isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } }), titleVisibility: .visible, presenting: deleting) { w in
            Button("Delete \(w.name)", role: .destructive) { Task { await run("Deleted") { try await $0.delete("/pipelines/\(w.id)") } } }
        }
    }
    func load() async {
        guard let api = app.api else { return }
        if let r: WorkflowsReply = await app.track({ try await api.get("/pipelines") }) { list = r.pipelines; promote = r.promote ?? ""; loaded = true }
    }
    func run(_ done: String, _ work: (API) async throws -> Void) async { guard let api = app.api else { return }; _ = await app.act(done) { try await work(api) }; await load() }
    func run(_ done: String, _ work: (API) async throws -> Data) async { guard let api = app.api else { return }; _ = await app.act(done) { try await work(api) }; await load() }
}

struct WorkflowDraft: Identifiable {
    struct Row: Identifiable { let id = UUID(); var serverId: String?; var label = "" }
    struct Field: Identifiable { let id = UUID(); var serverId: String?; var label = ""; var type = "text"; var options = "" }
    let id = UUID()
    var original: Workflow?
    var name = ""
    var stages = [Row(label: "To do"), Row(label: "Doing"), Row(label: "Done")]
    var fields: [Field] = []
    init() {}
    init(_ w: Workflow) {
        original = w; name = w.name; stages = w.stages.map { Row(serverId: $0.id, label: $0.label) }
        fields = w.fields.map { Field(serverId: $0.id, label: $0.label, type: $0.type, options: ($0.options ?? []).joined(separator: ", ")) }
    }
    var body: [String: Any] {
        ["name": name, "stages": stages.map { s -> [String: Any] in s.serverId.map { ["id": $0, "label": s.label] } ?? ["label": s.label] },
         "fields": fields.filter { !$0.label.trimmingCharacters(in: .whitespaces).isEmpty }.map { f -> [String: Any] in
            var o: [String: Any] = ["label": f.label, "type": f.type]
            if let id = f.serverId { o["id"] = id }
            if f.type == "select" { o["options"] = f.options.split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty } }
            return o
         }]
    }
    var valid: Bool { !name.trimmingCharacters(in: .whitespaces).isEmpty && stages.count >= 2 && stages.allSatisfy { !$0.label.trimmingCharacters(in: .whitespaces).isEmpty } }
}

private struct WorkflowEditor: View {
    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss
    @State var draft: WorkflowDraft
    var saved: () async -> Void
    @State private var busy = false
    @State private var needsTarget = false
    private let types = [("text", "Text"), ("number", "Number"), ("date", "Date"), ("select", "Choice"), ("checkbox", "Yes / no")]
    private var removed: [Stage] { (draft.original?.stages ?? []).filter { s in !draft.stages.contains { $0.serverId == s.id } } }
    var body: some View {
        NavigationStack {
            Form {
                TextField("Name", text: $draft.name)
                Section {
                    ForEach($draft.stages) { $s in TextField("Stage name", text: $s.label).deleteDisabled(draft.stages.count <= 2) }
                        .onDelete { draft.stages.remove(atOffsets: $0) }.onMove { draft.stages.move(fromOffsets: $0, toOffset: $1) }
                    Button { draft.stages.insert(.init(), at: max(0, draft.stages.count - 1)) } label: { Label("Add a stage", systemImage: "plus") }
                } header: { Text("Stages, in order") } footer: { Text("Reaching the last stage closes the ticket.") }
                Section {
                    ForEach($draft.fields) { $f in
                        VStack(alignment: .leading) {
                            HStack { TextField("Field name", text: $f.label); Picker("Type", selection: $f.type) { ForEach(types, id: \.0) { Text($0.1).tag($0.0) } }.labelsHidden() }
                            if f.type == "select" { TextField("Choices, separated by commas", text: $f.options).font(.subheadline) }
                        }
                    }.onDelete { draft.fields.remove(atOffsets: $0) }
                    Button { draft.fields.append(.init()) } label: { Label("Add a field", systemImage: "plus") }
                } header: { Text("Extra fields") } footer: { Text("For example Room, Cost or Vendor.") }
            }
            .environment(\.editMode, .constant(.active))
            .navigationTitle(draft.original == nil ? "New workflow" : "Edit workflow").inlineTitle()
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) { Button("Save") { Task { await save() } }.disabled(busy || !draft.valid) }
            }
            .confirmationDialog("Some tickets are in a stage you removed. Where should they go?", isPresented: $needsTarget, titleVisibility: .visible) {
                ForEach(draft.stages.filter { $0.serverId != nil }) { s in Button(s.label) { Task { await save(moveTo: s.serverId) } } }
            }
        }
    }
    func save(moveTo: String? = nil) async {
        guard let api = app.api else { return }
        busy = true; defer { busy = false }
        var body = draft.body
        if let moveTo { body["moveStages"] = Dictionary(uniqueKeysWithValues: removed.map { ($0.id, moveTo) }) }
        do {
            if let w = draft.original { try await api.post("/pipelines/\(w.id)", body, method: "PATCH") } else { try await api.post("/pipelines", body) }
            Haptic.success(); await saved(); dismiss()
        } catch {
            if (error as? APIError)?.status == 409, moveTo == nil, !removed.isEmpty { needsTarget = true } else { app.fail(error.localizedDescription) }
        }
    }
}
