import SwiftUI
import PhotosUI

struct BuiltIn: Identifiable, Hashable {
    var id: String, name: String, icon: String, what: String
    static let all = [
        BuiltIn(id: "google", name: "Your Google account", icon: "person.crop.circle", what: "Sign in once so the assistant can read your Gmail, Drive, Chat and Contacts."),
        BuiltIn(id: "gmail", name: "Gmail", icon: "envelope", what: "Reads your mail so it can find things to track."),
        BuiltIn(id: "contacts", name: "Google Contacts (names)", icon: "person.2", what: "Shows a contact's name instead of a bare phone number."),
        BuiltIn(id: "chat", name: "Google Chat bot", icon: "bubble.left", what: "Lets you message the assistant from Google Chat."),
        BuiltIn(id: "drive", name: "Google Drive index", icon: "folder", what: "Indexes chosen Drive folders so questions can use them."),
        BuiltIn(id: "canopy", name: "Canopy", icon: "graduationcap", what: "Your school planner: classes, assignments and grades."),
        BuiltIn(id: "whisper", name: "Speech-to-text", icon: "mic", what: "Turns voice notes into text."),
        BuiltIn(id: "ntfy", name: "Phone push (ntfy)", icon: "bell", what: "Sends reminders and nags to your phone."),
        BuiltIn(id: "files", name: "File index", icon: "doc.text.magnifyingglass", what: "Indexes folders on the server so you can ask questions about them."),
        BuiltIn(id: "github", name: "Mac app downloads", icon: "laptopcomputer", what: "Where the Mac app is downloaded from."),
    ]
}

struct ConnectorsView: View {
    @Environment(AppModel.self) private var app
    @State private var integrations: [String: Integration] = [:]
    @State private var settings: [ServerSetting] = []
    @State private var guides: [SetupGuide] = []
    @State private var connectors: [Connector] = []
    @State private var loaded = false
    @State private var adding = false
    var body: some View {
        List {
            OfflineSection { await load() }
            if !loaded { LoadingRow { await load() } } else {
                Section("Connectors you added") {
                    if connectors.isEmpty { Text("None yet. Add one from a service's docs and key, or an MCP server's address.").font(.footnote).foregroundStyle(.secondary) }
                    ForEach(connectors) { c in
                        NavigationLink { ConnectorView(id: c.id, initial: c) { await load() } } label: {
                            HStack(spacing: 12) {
                                HealthDot(on: c.status == "enabled", ok: c.lastError == nil && integrations[c.id]?.ok != false)
                                VStack(alignment: .leading) { Text(c.manifest.name); Text(c.lastError ?? c.status.capitalized).font(.caption).foregroundStyle(c.lastError == nil ? Color.secondary : .red).lineLimit(1) }
                            }
                        }
                    }
                    Button { adding = true } label: { Label("Add a connector", systemImage: "plus") }
                }
                Section("Built in") {
                    ForEach(BuiltIn.all) { b in
                        let (on, ok, detail) = state(b)
                        NavigationLink { BuiltInView(item: b, state: detail, problem: on && ok == false, settings: settings.filter { $0.connection == b.id }, guide: guides.first { $0.id == b.id }) { await load() } } label: {
                            HStack(spacing: 12) { HealthDot(on: on, ok: ok); VStack(alignment: .leading) { Text(b.name); Text(detail).font(.caption).foregroundStyle(on && ok == false ? .red : .secondary).lineLimit(2) } }
                        }
                    }
                }
            }
        }
        .groupedList().navigationTitle("Connectors").inlineTitle()
        .task { await load() }.refreshable { await load() }
        .sheet(isPresented: $adding) { AddConnectorSheet { await load() }.notices(app) }
    }
    private func state(_ b: BuiltIn) -> (Bool, Bool?, String) {
        switch b.id {
        case "google": let on = settings.first { $0.key == "GOOGLE_REFRESH_TOKEN" }?.isSet ?? false; return (on, on ? true : nil, on ? "Connected" : "Not connected")
        case "github": let v = settings.first { $0.key == "GITHUB_REPO" }?.value ?? ""; return (true, true, v.isEmpty ? "Default" : v)
        default: guard let i = integrations[b.id], i.configured else { return (false, nil, "Not set up") }; return (true, i.ok, i.detail)
        }
    }
    func load() async {
        guard let api = app.api else { return }
        async let i: IntegrationsReply? = app.track { try await api.get("/status/integrations") }
        async let s: SettingsReply? = app.track { try await api.get("/settings") }
        async let g: GuidesReply? = app.track { try await api.get("/integrations/guides") }
        async let c: ConnectorsReply? = app.track { try await api.get("/connectors/full") }
        if let i = await i { integrations = Dictionary(i.integrations.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a }) }
        if let s = await s { settings = s.settings }
        if let g = await g { guides = g.guides }
        if let c = await c { connectors = c.connectors; loaded = true }
    }
}

/// A built-in connection: guided setup, its settings, and a help chat.
private struct BuiltInView: View {
    @Environment(AppModel.self) private var app
    var item: BuiltIn, state: String, problem: Bool, settings: [ServerSetting], guide: SetupGuide?
    var changed: () async -> Void
    @State private var edits: [String: String] = [:]
    @State private var pasted = ""
    @State private var result: SetupResult?
    @State private var needsRestart = false
    @State private var pickingKey = false
    @State private var google = false
    private func isSet(_ k: String) -> Bool { settings.first { $0.key == k }.map { $0.isSet } ?? false }
    var body: some View {
        Form {
            Section { Label(state, systemImage: problem ? "exclamationmark.triangle.fill" : item.icon).foregroundStyle(problem ? .red : .primary) } footer: { Text(item.what) }
            if needsRestart { Section { Button { Task { needsRestart = false; await app.restartServer(); await changed() } } label: { Label("Restart now to apply", systemImage: "arrow.clockwise") } } }
            if item.id == "google" {
                Section { Button { google = true } label: { Label(isSet("GOOGLE_REFRESH_TOKEN") ? "Connect again" : "Connect Google account", systemImage: "link") }.disabled(!isSet("GOOGLE_CLIENT_ID") || !isSet("GOOGLE_CLIENT_SECRET")) } footer: { if !isSet("GOOGLE_CLIENT_ID") || !isSet("GOOGLE_CLIENT_SECRET") { Text("Save the OAuth client ID and secret below first.") } }
            }
            if item.id == "chat" { Section { Button { pickingKey = true } label: { Label("Upload the service-account key file", systemImage: "doc.badge.arrow.up") } } }
            if let g = guide {
                Section {
                    DisclosureGroup("Guided setup") {
                        Text(g.summary).foregroundStyle(.secondary)
                        ForEach(g.links ?? [], id: \.self) { l in if let u = URL(string: l.url) { Link(destination: u) { Label(l.label, systemImage: "arrow.up.right.square") } } }
                        ForEach(Array(g.steps.enumerated()), id: \.offset) { n, s in HStack(alignment: .firstTextBaseline) { Text("\(n + 1).").foregroundStyle(.secondary).monospacedDigit(); Text(s) } }
                        VStack(alignment: .leading, spacing: 6) {
                            Text("What to paste").font(.subheadline.bold())
                            ForEach(g.fields, id: \.self) { f in Text("**\(f.label)**\(f.optional == true ? " (optional)" : ""): \(f.hint)").font(.footnote) }
                        }
                        if let n = g.note { Text(n).font(.footnote).foregroundStyle(.secondary) }
                        TextField("One value per line", text: $pasted, axis: .vertical).lineLimit(3...10).plainInput()
                        Button("Save these") { Task { await setup(g) } }.disabled(pasted.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                        if let r = result {
                            if !r.saved.isEmpty { Label("Saved: " + r.saved.joined(separator: ", "), systemImage: "checkmark.circle").foregroundStyle(.green) }
                            if !r.missing.isEmpty { Label("Still needed: " + r.missing.joined(separator: ", "), systemImage: "exclamationmark.circle").foregroundStyle(.orange) }
                            if !r.ignored.isEmpty { Text("Not recognised: " + r.ignored.joined(separator: ", ")).font(.footnote).foregroundStyle(.secondary) }
                        }
                    }
                }
            }
            if !settings.isEmpty {
                Section { ForEach(settings) { s in SettingField(setting: s, value: Binding(get: { edits[s.key] }, set: { edits[s.key] = $0 })) }
                    Button("Save changes") { Task { await save() } }.disabled(edits.isEmpty)
                } header: { Text("Settings") } footer: { Text("Changes apply after a restart.") }
            }
            HelpChat(topic: item.id)
        }
        .navigationTitle(item.name).inlineTitle()
        .sheet(isPresented: $google) { GoogleSheet { needsRestart = false; await app.restartServer(); await changed() }.notices(app) }
        .fileImporter(isPresented: $pickingKey, allowedContentTypes: [.json]) { r in if case .success(let u) = r { Task { await uploadKey(u) } } }
    }
    func setup(_ g: SetupGuide) async {
        guard let api = app.api else { return }
        if let r: SetupResult = await app.act(nil, { try await api.post("/integrations/\(g.id)/setup", ["text": pasted], as: SetupResult.self) }) { result = r; pasted = ""; if r.restart { needsRestart = true }; await changed() }
    }
    func save() async {
        guard let api = app.api else { return }
        if await app.act("Saved. Restart to apply.", { try await api.post("/settings", ["values": edits], method: "PUT") }) != nil { edits = [:]; needsRestart = true; await changed() }
    }
    func uploadKey(_ u: URL) async {
        guard let api = app.api else { return }
        let ok = u.startAccessingSecurityScopedResource(); defer { if ok { u.stopAccessingSecurityScopedResource() } }
        guard let d = try? Data(contentsOf: u) else { app.fail("Couldn't read that file."); return }
        if await app.act("Key uploaded. Restart to apply.", { try await api.postRaw("/admin/service-account", d, contentType: "application/json") }) != nil { needsRestart = true; await changed() }
    }
}

private struct GoogleSheet: View {
    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss
    var connected: () async -> Void
    @State private var url: URL?
    @State private var pasted = ""
    @State private var busy = false
    @State private var problem: String?
    var body: some View {
        NavigationStack {
            Form {
                Section("1. Approve access") { if let url { Link(destination: url) { Label("Open Google and approve", systemImage: "arrow.up.right.square") } } else if problem == nil { ProgressView() } }
                Section("2. Copy the address") { Text("The browser then lands on a localhost page that fails to load. That is expected. Copy the whole address from the address bar.") }
                Section("3. Paste it here") { TextField("http://localhost:1/?code=…", text: $pasted, axis: .vertical).lineLimit(2...5).plainInput(keyboard: .url) }
                if let problem { Text(problem).foregroundStyle(.red) }
            }
            .navigationTitle("Connect Google").inlineTitle()
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }; ToolbarItem(placement: .confirmationAction) { Button("Connect") { Task { await finish() } }.disabled(busy || pasted.isEmpty) } }
            .task {
                struct R: Decodable { var url: String }
                do { if let api = app.api { url = URL(string: try await api.post("/google/connect/url", as: R.self).url) } } catch { problem = error.localizedDescription }
            }
        }
    }
    func finish() async {
        guard let api = app.api else { return }
        busy = true; defer { busy = false }; problem = nil
        do { try await api.post("/google/connect/finish", ["pasted": pasted]); dismiss(); await connected() } catch { problem = error.localizedDescription }
    }
}

/// Ask a question about setting something up, with screenshots if that helps.
struct HelpChat: View {
    @Environment(AppModel.self) private var app
    var topic: String
    private struct Turn: Identifiable { let id = UUID(); var role: String; var text: String }
    @State private var turns: [Turn] = []
    @State private var q = ""
    @State private var busy = false
    @State private var picks: [PhotosPickerItem] = []
    @State private var pictures: [PickedPicture] = []
    var body: some View {
        Section {
            ForEach(turns) { t in VStack(alignment: .leading, spacing: 4) { Text(t.role == "me" ? "You" : "Assistant").font(.caption).foregroundStyle(.secondary); MarkdownText(text: t.text) } }
            if busy { HStack { ProgressView(); Text("Thinking…").foregroundStyle(.secondary) } }
            PictureStrip(pictures: $pictures)
            HStack {
                TextField("Describe what you see", text: $q, axis: .vertical).lineLimit(1...5)
                PhotosPicker(selection: $picks, maxSelectionCount: 4, matching: .images) { Image(systemName: "photo.badge.plus") }.buttonStyle(.borderless).accessibilityLabel("Attach a screenshot")
                Button { Task { await send() } } label: { Image(systemName: "arrow.up.circle.fill").font(.title2) }.buttonStyle(.borderless).accessibilityLabel("Send").disabled(busy || (q.trimmingCharacters(in: .whitespaces).isEmpty && pictures.isEmpty))
            }
        } header: { Text("Stuck? Ask for help") } footer: { Text("Leave keys and secrets out of screenshots if you can.") }
        .onChange(of: picks) { _, p in guard !p.isEmpty else { return }; Task { pictures += await PickedPicture.load(p); picks = [] } }
    }
    private func send() async {
        guard let api = app.api else { return }
        busy = true; defer { busy = false }
        let body: [String: Any] = ["question": q, "topic": topic, "history": turns.suffix(6).map { ["role": $0.role, "text": $0.text] }, "images": pictures.map(\.payload)]
        let asked = q
        if let r: ResultReply = await app.act(nil, { try await api.post("/help", body, as: ResultReply.self) }) { turns += [Turn(role: "me", text: asked.isEmpty ? "(screenshot)" : asked), Turn(role: "bot", text: r.answer ?? "")]; q = ""; pictures = [] }
    }
}

/// One added connector.
private struct ConnectorView: View {
    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss
    var id: String
    var changed: () async -> Void
    @State private var c: Connector
    @State private var approval: Int?
    @State private var key = ""
    @State private var instructions: String
    @State private var busy = false
    @State private var result: String?
    @State private var confirmDelete = false
    init(id: String, initial: Connector, changed: @escaping () async -> Void) { self.id = id; self.changed = changed; _c = State(initialValue: initial); _instructions = State(initialValue: initial.manifest.instructions ?? "") }
    private var needsKey: Bool { c.manifest.auth.type != "none" }
    var body: some View {
        Form {
            Section {
                Text(c.manifest.description)
                LabeledContent("Status") { Chip(text: c.status, color: c.status == "enabled" ? .green : .orange) }
                LabeledContent(c.manifest.mcp != nil ? "MCP server" : "Address", value: c.manifest.mcp?.url ?? c.manifest.baseUrl)
                if let p = c.manifest.poll { LabeledContent("Reads", value: "every \(Int(p.intervalMinutes)) min") }
                if let r = c.lastRunAt { LabeledContent("Last run", value: r.shortTime) }
                if let e = c.lastError { Text(e).foregroundStyle(.red).font(.footnote).textSelection(.enabled) }
            }
            if c.status == "proposed" {
                Section("Needs your approval first") {
                    if let approval {
                        Button { Task { await run("Approved. Add the key, test it, then enable it.") { try await $0.post("/approvals/\(approval)/approve") } } } label: { Label("Approve", systemImage: "checkmark") }
                        Button(role: .destructive) { Task { await run("Rejected") { try await $0.post("/approvals/\(approval)/reject") } } } label: { Label("Reject", systemImage: "xmark") }
                    } else { NavigationLink("Review approvals") { ApprovalsView() } }
                }
            } else {
                if needsKey, let name = c.secretName {
                    Section { SecureField(c.secretSet == true ? "Set. Type to replace" : "Not set", text: $key); Button("Save key") { Task { if await run("Key saved", { try await $0.post("/secrets/\(name)", ["value": key], method: "PUT") }) { key = "" } } }.disabled(key.isEmpty) } header: { Text("Key") } footer: { Text("Kept on the server only; the model never sees it.") }
                }
                Section {
                    Button { Task { await tell { try await $0.post("/connectors/\(id)/test", as: ResultReply.self) } } } label: { Label("Test", systemImage: "play") }
                    if c.status == "enabled" { Button { Task { await run("Disabled") { try await $0.post("/connectors/\(id)/disable") } } } label: { Label("Disable", systemImage: "pause") } }
                    else { Button { Task { await tell { try await $0.post("/connectors/\(id)/enable", as: ResultReply.self) } } } label: { Label("Enable", systemImage: "power") } }
                }
            }
            if let acts = c.manifest.actions, !acts.isEmpty {
                Section {
                    if c.status == "enabled" { Toggle("Propose changes from messages others send", isOn: Binding(get: { c.manifest.actOnReceived ?? false }, set: { on in Task { await run(nil) { try await $0.post("/connectors/\(id)/act-on-received", ["on": on], method: "PUT") } } })) }
                    ForEach(acts) { a in
                        VStack(alignment: .leading, spacing: 4) {
                            if a.method == "DELETE" { HStack { Text(a.name); Spacer(); Text("always asks").font(.caption).foregroundStyle(.secondary) } }
                            else { Toggle(a.name, isOn: Binding(get: { c.autoActions.contains(a.id) }, set: { on in Task { await run(on ? "\(a.name) runs without asking" : "\(a.name) asks first") { try await $0.post("/connectors/\(id)/actions/\(a.id)/auto", ["allow": on]) } } })) }
                            Text(a.description).font(.caption).foregroundStyle(.secondary)
                        }
                    }
                } header: { Text("What it can do") } footer: { Text("Switched on means no need to ask, and only for things you say yourself. Everything else waits for your approval.") }
            }
            Section {
                TextField("Ignore anything under 5 points…", text: $instructions, axis: .vertical).lineLimit(3...10)
                Button("Save instructions") { Task { await run("Instructions saved") { try await $0.post("/connectors/\(id)/instructions", ["text": instructions], method: "PUT") } } }.disabled(instructions == (c.manifest.instructions ?? ""))
            } header: { Text("Your instructions") } footer: { Text("Shown to the assistant whenever it handles this service. They can't override approvals.") }
            Section { Button("Delete connector", role: .destructive) { confirmDelete = true } }
        }
        .disabled(busy).navigationTitle(c.manifest.name).inlineTitle()
        .task { await reload() }.refreshable { await reload() }
        .alert(c.manifest.name, isPresented: Binding(get: { result != nil }, set: { if !$0 { result = nil } })) { Button("OK") {} } message: { Text(result ?? "") }
        .confirmationDialog("Delete this connector?", isPresented: $confirmDelete, titleVisibility: .visible) {
            Button("Delete", role: .destructive) { Task { guard let api = app.api else { return }; if await app.act("Deleted", { try await api.delete("/connectors/\(id)") }) != nil { await changed(); dismiss() } } }
        } message: { Text("It stops running. Its past messages stay.") }
    }
    func reload() async {
        guard let api = app.api else { return }
        if let r: ConnectorsReply = await app.track({ try await api.get("/connectors/full") }), let x = r.connectors.first(where: { $0.id == id }) { if instructions == c.manifest.instructions ?? "" { instructions = x.manifest.instructions ?? "" }; c = x }
        if c.status == "proposed", let a: ApprovalsReply = await app.track({ try await api.get("/approvals") }) { approval = a.approvals.first { $0.kind == "connector" && $0.payload?["id"]?.string == id }?.id }
    }
    @discardableResult func run(_ done: String?, _ work: (API) async throws -> Data) async -> Bool {
        guard let api = app.api else { return false }
        busy = true; defer { busy = false }
        let ok = await app.act(done) { try await work(api) } != nil
        await reload(); await changed(); return ok
    }
    func tell(_ work: (API) async throws -> ResultReply) async {
        guard let api = app.api else { return }
        busy = true; defer { busy = false }
        if let r = await app.act(nil, { try await work(api) }) { result = r.result ?? "Done" }
        await reload(); await changed()
    }
}

private struct AddConnectorSheet: View {
    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss
    var added: () async -> Void
    @State private var input = ""
    @State private var key = ""
    @State private var label = ""
    @State private var laterKey = ""
    @State private var job: AutoJob?
    @State private var busy = false
    var body: some View {
        NavigationStack {
            Form {
                if let j = job {
                    Section("Progress") {
                        ForEach(Array(j.steps.enumerated()), id: \.offset) { n, s in StepRow(text: s, running: j.state == "running" && n == j.steps.count - 1) }
                        if j.steps.isEmpty && j.state == "running" { ProgressView() }
                    }
                    if j.state == "needs_key" { Section { SecureField(j.secret ?? "API key", text: $laterKey); Button("Continue") { Task { await sendKey(j) } }.disabled(busy || laterKey.isEmpty) } header: { Text("It needs a key") } }
                    if let r = j.result, j.state != "running" { Section { Label(r, systemImage: j.state == "done" ? "checkmark.circle.fill" : "xmark.octagon.fill").foregroundStyle(j.state == "done" ? .green : .red); if j.state == "failed" { Button("Edit and try again") { job = nil } } } }
                } else {
                    Section { TextField("Docs, a docs link, an MCP address, or the service's name", text: $input, axis: .vertical).lineLimit(5...14).plainInput() } footer: { Text("Paste whatever the service gave you. Keys inside it are pulled out and kept on the server. Every change it makes asks you first.") }
                    Section { SecureField("API key (optional)", text: $key); TextField("Name (optional)", text: $label) } footer: { Text("A name helps when you connect the same service twice.") }
                }
                HelpChat(topic: "connector")
            }
            .navigationTitle("Add a connector").inlineTitle()
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Close") { dismiss() } }
                if job == nil { ToolbarItem(placement: .confirmationAction) { Button("Connect") { Task { await start() } }.disabled(busy || input.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty) } }
            }
            .task(id: job?.state == "running" ? job?.id : nil) { await watch() }
        }
    }
    func start() async {
        guard let api = app.api else { return }
        busy = true; defer { busy = false }
        var b: [String: Any] = ["input": input]; if !key.isEmpty { b["apiKey"] = key }; if !label.isEmpty { b["label"] = label }
        if let r: AutoJobReply = await app.act(nil, { try await api.post("/connectors/auto", b, as: AutoJobReply.self) }) { key = ""; job = r.job }
    }
    func sendKey(_ j: AutoJob) async {
        guard let api = app.api else { return }
        busy = true; defer { busy = false }
        if let r: AutoJobReply = await app.act(nil, { try await api.post("/connectors/auto/\(j.id)/key", ["apiKey": laterKey], as: AutoJobReply.self) }) { laterKey = ""; job = r.job }
    }
    func watch() async {
        guard let api = app.api, let id = job?.id else { return }
        while !Task.isCancelled, job?.state == "running" {
            if let r: AutoJobReply = await app.track({ try await api.get("/connectors/auto/\(id)") }) { job = r.job; if r.job.state != "running" { await added() } }
            try? await Task.sleep(for: .seconds(1))
        }
    }
}

private struct StepRow: View {
    var text: String
    var running: Bool
    var body: some View {
        HStack(alignment: .firstTextBaseline) {
            if running { ProgressView().controlSize(.small) } else { Image(systemName: "checkmark").foregroundStyle(.secondary) }
            Text(text)
        }
    }
}
