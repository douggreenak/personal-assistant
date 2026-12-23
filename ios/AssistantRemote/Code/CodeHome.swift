import SwiftUI

/// The Code tab: projects and sessions on the left (a stack on iPhone), the open session on the right (iPad / large iPhone).
struct CodeHome: View {
    @Environment(AppModel.self) private var app
    @Environment(\.scenePhase) private var phase
    @State private var projects: [CodeProject] = []
    @State private var status: CodeStatus?
    @State private var selection: String?
    @State private var loaded = false
    @State private var newSessionFor: CodeProject?
    @State private var showAddProject = false
    @State private var showUsage = false
    @State private var showServer = false
    @State private var renaming: CodeProject?
    @State private var renameText = ""
    @State private var removing: CodeProject?
    @State private var visibility: NavigationSplitViewVisibility = .automatic

    var body: some View {
        NavigationSplitView(columnVisibility: $visibility) {
            sidebar
        } detail: {
            if let id = selection {
                // The id is on the stack, not the root view: a new session gets a fresh stack, view state and poll loop.
                NavigationStack { SessionView(model: SessionModel(kind: .managed(id), app: app), onDeleted: { selection = nil; Task { await load() } }) }.id(id)
            } else {
                ContentUnavailableView("Pick a session", systemImage: "terminal", description: Text("Or start a new one from a project."))
            }
        }
        .task(id: phase) {
            guard phase == .active else { return }
            while !Task.isCancelled { await load(); try? await Task.sleep(for: .seconds(4)) }
        }
        .sheet(item: $newSessionFor) { p in NewSessionSheet(project: p, status: status) { id in selection = id; Task { await load() } } }
        .sheet(isPresented: $showAddProject) { AddProjectSheet { Task { await load() } } }
        .sheet(isPresented: $showUsage) { NavigationStack { UsageView() } }
        .sheet(isPresented: $showServer) { NavigationStack { ServerView(open: { key in showServer = false; externalKey = key }) }.notices(app) }
        .sheet(item: Binding(get: { externalKey.map { ExtKey(id: $0) } }, set: { externalKey = $0?.id })) { k in
            NavigationStack { SessionView(model: SessionModel(kind: .external(k.id), app: app)) }.notices(app)
        }
        .alert("Rename project", isPresented: Binding(get: { renaming != nil }, set: { if !$0 { renaming = nil } })) {
            TextField("Name", text: $renameText)
            Button("Save") { if let p = renaming { Task { await rename(p) } } }
            Button("Cancel", role: .cancel) {}
        }
        .confirmationDialog("Delete this session?", isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } }), titleVisibility: .visible, presenting: deleting) { s in
            Button("Delete", role: .destructive) { Task { await deleteSession(s) } }
        } message: { s in Text("“\(s.displayTitle)” stops and leaves the list. The conversation file stays on the server.") }
        .confirmationDialog("Remove this project?", isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }), titleVisibility: .visible) {
            Button("Remove", role: .destructive) { if let p = removing { Task { await remove(p) } } }
        } message: { Text("Its sessions stop and leave the list. The folder and conversations stay on the server.") }
    }
    @State private var externalKey: String?
    @State private var deleting: CodeSession?
    struct ExtKey: Identifiable { var id: String }

    var sidebar: some View {
        List(selection: $selection) {
            if let e = app.lastError, !app.online { Section { ErrorBanner(text: e) { Task { await load() } } }.listRowBackground(Color.clear).listRowInsets(.init()) }
            if let s = status, !s.enabled || !s.tmux {
                Label(!s.enabled ? "The Code tab is turned off on the server (Settings → Code)." : "tmux is not available on the server.", systemImage: "exclamationmark.triangle").foregroundStyle(.orange)
            }
            ForEach(projects) { p in
                Section {
                    ForEach(p.sessions) { s in
                        SessionRowView(session: s).tag(s.id)
                            .swipeActions { Button("Delete") { deleting = s }.tint(.red) }
                    }
                    Button { newSessionFor = p } label: { Label("New session", systemImage: "plus") }
                } header: {
                    HStack { Text(p.name); Spacer(); Text(p.rel).font(.caption2).foregroundStyle(.tertiary).textCase(nil)
                        Menu {
                            Button { renameText = p.name; renaming = p } label: { Label("Rename", systemImage: "pencil") }
                            Button(role: .destructive) { removing = p } label: { Label("Remove project", systemImage: "trash") }
                        } label: { Image(systemName: "ellipsis.circle").frame(width: 44, height: 32).contentShape(.rect) }.accessibilityLabel("Actions for \(p.name)")
                    }
                }
            }
            if loaded && projects.isEmpty {
                ContentUnavailableView { Label("No projects yet", systemImage: "folder.badge.plus") } description: { Text("Add a folder from the server to start Claude Code sessions in it.") } actions: { Button("Add project") { showAddProject = true }.buttonStyle(.glassProminent) }
            }
        }
        .navigationTitle("Code")
        .refreshable { await load() }
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) { Button { showAddProject = true } label: { Image(systemName: "folder.badge.plus").frame(minWidth: 44, minHeight: 44).contentShape(.rect) }.accessibilityLabel("Add project") }
            // Not .bottomBar: on iPhone the tab bar covers it.
            ToolbarItemGroup(placement: .topBarLeading) {
                Button { showUsage = true } label: { Image(systemName: "chart.bar").frame(minWidth: 44, minHeight: 44).contentShape(.rect) }.accessibilityLabel("Usage")
                Button { showServer = true } label: { Image(systemName: "server.rack").frame(minWidth: 44, minHeight: 44).contentShape(.rect) }.accessibilityLabel("Server")
            }
        }
    }

    func load() async {
        guard let api = app.api else { return }
        if let r: ProjectsReply = await app.track({ try await api.get("/code/projects") }) { projects = r.projects; loaded = true }
        if status == nil { status = await app.track { try await api.get("/code/status") } }
    }
    func rename(_ p: CodeProject) async {
        guard let api = app.api else { return }
        _ = await app.act("Renamed") { try await api.post("/code/projects/\(p.id)", ["name": renameText], method: "PATCH") }; await load()
    }
    func remove(_ p: CodeProject) async {
        guard let api = app.api else { return }
        _ = await app.act("Removed") { try await api.delete("/code/projects/\(p.id)") }
        if let s = selection, p.sessions.contains(where: { $0.id == s }) { selection = nil }
        await load()
    }
    func deleteSession(_ s: CodeSession) async {
        guard let api = app.api else { return }
        _ = await app.act("Deleted") { try await api.delete("/code/sessions/\(s.id)") }
        if selection == s.id { selection = nil }
        await load()
    }
}

struct SessionRowView: View {
    var session: CodeSession
    var body: some View {
        HStack(spacing: 12) {
            StateDot(state: session.liveState, size: 11)
            VStack(alignment: .leading, spacing: 2) {
                Text(session.displayTitle).lineLimit(1)
                Text("\(session.liveState.label) · \(session.model) · \(modeLabel(session.permissionMode))").font(.caption).foregroundStyle(.secondary).lineLimit(1)
            }
        }
        .padding(.vertical, 2)
        .accessibilityElement(children: .combine)
    }
}

struct NewSessionSheet: View {
    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss
    var project: CodeProject
    var status: CodeStatus?
    var created: (String) -> Void
    @State private var title = ""
    @State private var model = "sonnet"
    @State private var mode = ""
    @State private var prompt = ""
    @State private var busy = false
    @State private var error: String?

    var body: some View {
        NavigationStack {
            Form {
                Section("Project") { Text(project.name) }
                Section("Session") {
                    TextField("Name (optional)", text: $title)
                    Picker("Model", selection: $model) { Text("Sonnet").tag("sonnet"); Text("Opus").tag("opus"); Text("Haiku").tag("haiku") }
                    Picker("Permissions", selection: $mode) {
                        Text("Server default").tag("")
                        ForEach(status?.modes ?? ["manual", "acceptEdits", "plan"], id: \.self) { Text(modeLabel($0)).tag($0) }
                    }
                }
                Section("First message (optional)") { TextField("What should Claude do?", text: $prompt, axis: .vertical).lineLimit(3...8) }
                if let error { Text(error).foregroundStyle(.red).font(.footnote) }
            }
            .navigationTitle("New session").inlineTitle()
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) { Button { Task { await create() } } label: { if busy { ProgressView() } else { Text("Start") } }.disabled(busy) }
            }
        }
        .presentationDetents([.large])
    }
    func create() async {
        guard let api = app.api else { return }
        busy = true; defer { busy = false }
        var body: [String: Any] = ["model": model]
        if !title.isEmpty { body["title"] = title }
        if !mode.isEmpty { body["permissionMode"] = mode }
        if !prompt.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { body["prompt"] = prompt }
        do { let r: SessionReply = try await api.post("/code/projects/\(project.id)/sessions", body, as: SessionReply.self); Haptic.success(); created(r.session.id); dismiss() }
        catch { self.error = error.localizedDescription }
    }
}

struct AddProjectSheet: View {
    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss
    var added: () -> Void
    @State private var folders: FoldersReply?
    @State private var path = ""
    @State private var name = ""
    @State private var createNew = false
    @State private var newFolder = ""
    @State private var cloneURL = ""
    @State private var error: String?
    @State private var busy = false

    var body: some View {
        NavigationStack {
            List {
                Section("Folder on the server") {
                    if let f = folders {
                        if let parent = f.parent { Button { Task { await open(parent) } } label: { Label("..", systemImage: "arrow.up.left") } }
                        ForEach(f.dirs) { d in Button { Task { await open(d.rel) } } label: { Label(d.name, systemImage: "folder") } }
                        if f.dirs.isEmpty { Text("No sub-folders").foregroundStyle(.secondary) }
                    } else { ProgressView() }
                    LabeledContent("Selected", value: path.isEmpty ? "(projects folder)" : path)
                }
                Section("Optional") {
                    TextField("Project name", text: $name)
                    Toggle("Create a new sub-folder", isOn: $createNew)
                    if createNew { TextField("New folder name", text: $newFolder).plainInput() }
                    TextField("…or clone https:// repo into it", text: $cloneURL).plainInput(keyboard: .url)
                }
                if let error { Text(error).foregroundStyle(.red).font(.footnote) }
            }
            .navigationTitle("Add project").inlineTitle()
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) { Button { Task { await add() } } label: { if busy { ProgressView() } else { Text("Add") } }.disabled(busy) }
            }
            .task { await open("") }
        }
    }
    func open(_ rel: String) async {
        guard let api = app.api else { return }
        if let f: FoldersReply = await app.track({ try await api.get("/code/folders", ["path": rel]) }) { folders = f; path = f.path }
    }
    func add() async {
        guard let api = app.api else { return }
        busy = true; defer { busy = false }
        let folder = createNew && !newFolder.isEmpty ? (path.isEmpty ? newFolder : path + "/" + newFolder) : path
        var body: [String: Any] = ["folder": folder.isEmpty ? "." : folder, "create": createNew]
        if !name.isEmpty { body["name"] = name }
        if !cloneURL.isEmpty { body["cloneUrl"] = cloneURL }
        do { _ = try await api.post("/code/projects", body); Haptic.success(); added(); dismiss() }
        catch { self.error = error.localizedDescription }
    }
}
