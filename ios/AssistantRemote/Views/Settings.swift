import SwiftUI

struct ConnectView: View {
    @Environment(AppModel.self) private var app
    @State private var url = ""
    @State private var token = ""
    @State private var testing = false
    @State private var message: String?
    @State private var ok = false
    var onDone: (() -> Void)?

    var body: some View {
        Form {
            Section {
                TextField("Server address", text: $url, prompt: Text("http://192.168.1.95:8090")).plainInput(keyboard: .url)
                SecureField("Access token", text: $token)
            } header: { Text("Your assistant") } footer: {
                Text("The address of your server on your network or Tailscale, and the ASSISTANT_TOKEN from its .env file. The token is kept in the iOS Keychain on this device only.")
            }
            Section {
                Button { Task { await test() } } label: { HStack { if testing { ProgressView() }; Text("Test & save connection") } }.disabled(testing || url.isEmpty || token.isEmpty)
                if let message { Label(message, systemImage: ok ? "checkmark.circle.fill" : "xmark.octagon.fill").foregroundStyle(ok ? .green : .red).font(.footnote) }
            }
        }
        .onAppear { url = app.serverURL; token = app.token }
    }

    func test() async {
        testing = true; defer { testing = false }
        guard let base = AppModel.normalize(url) else { ok = false; message = "That doesn't look like an address."; return }
        let api = API(base: base, token: token.trimmingCharacters(in: .whitespacesAndNewlines))
        do {
            struct H: Decodable { var ok: Bool }
            let _: H = try await api.get("/healthz", timeout: 10)
            let s: CodeStatus = try await api.get("/code/status", timeout: 10)   // needs the token: proves it works
            app.serverURL = url; app.token = token.trimmingCharacters(in: .whitespacesAndNewlines)
            ok = true; message = s.enabled ? "Connected. Code tab is on (\(s.maxSessions) sessions max)." : "Connected, but the Code tab is off on the server."
            Haptic.success(); onDone?()
        } catch { ok = false; message = error.localizedDescription; Haptic.warn() }
    }
}

struct SettingsView: View {
    @Environment(AppModel.self) private var app
    @AppStorage("appearance") private var appearance = "auto"
    @AppStorage("accent") private var accent = Accent.blue.rawValue
    @State private var confirmOut = false
    @State private var changingPassword = false
    var body: some View {
        Form {
            Section("Appearance") {
                Picker("Theme", selection: $appearance) { Text("Auto").tag("auto"); Text("Light").tag("light"); Text("Dark").tag("dark") }.pickerStyle(.segmented)
                HStack {
                    ForEach(Accent.allCases) { a in
                        Button { accent = a.rawValue; Haptic.tap() } label: {
                            Circle().fill(a.color).frame(width: 32, height: 32).overlay { if accent == a.rawValue { Image(systemName: "checkmark").font(.footnote.bold()).foregroundStyle(.white) } }.frame(maxWidth: .infinity, minHeight: 44).contentShape(.rect)
                        }.buttonStyle(.plain).accessibilityLabel(a.rawValue).accessibilityAddTraits(accent == a.rawValue ? .isSelected : [])
                    }
                }
            }
            Section("Assistant") {
                NavigationLink { ServerSettingsView() } label: { Label("Assistant settings", systemImage: "slider.horizontal.3") }
                NavigationLink { BackupsView() } label: { Label("Backups", systemImage: "archivebox") }
                Button { changingPassword = true } label: { Label("Change web password", systemImage: "key") }
            }
            Section("Connection") {
                LabeledContent("Server", value: app.serverURL); LabeledContent("Status", value: app.online ? "Reachable" : "Offline")
                DisclosureGroup("Change connection") { ConnectViewInline() }
            }
            Section { Button("Sign out", role: .destructive) { confirmOut = true } } footer: { Text("Version \(Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "1.0")") }
        }
        .navigationTitle("Settings").inlineTitle()
        .confirmationDialog("Remove the saved token from this device?", isPresented: $confirmOut, titleVisibility: .visible) { Button("Sign out", role: .destructive) { app.tab = .code; app.signOut() } }
        .sheet(isPresented: $changingPassword) { PasswordSheet().notices(app) }
    }
}

private struct PasswordSheet: View {
    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss
    @State private var current = ""
    @State private var new = ""
    @State private var again = ""
    @State private var busy = false
    var body: some View {
        NavigationStack {
            Form {
                SecureField("Current password", text: $current).textContentType(.password)
                Section {
                    SecureField("New password", text: $new).textContentType(.newPassword); SecureField("Repeat new password", text: $again).textContentType(.newPassword)
                } footer: { Text(!again.isEmpty && new != again ? "The new passwords don't match." : "At least 8 characters. This is the password for the web page; this app signs in with its token.").foregroundStyle(!again.isEmpty && new != again ? .red : .secondary) }
            }
            .navigationTitle("Change password").inlineTitle()
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) { Button("Change") { Task { await change() } }.disabled(busy || new.count < 8 || new != again) }
            }
        }
    }
    func change() async {
        guard let api = app.api else { return }
        busy = true; defer { busy = false }
        if await app.act("Password changed", { try await api.post("/auth/password", ["current": current, "new": new]) }) != nil { dismiss() }
    }
}

/// One editable server setting. `value` is nil until it is changed.
struct SettingField: View {
    var setting: ServerSetting
    @Binding var value: String?
    static let clear = "__clear__"
    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            switch setting.type {
            case "bool": Toggle(setting.label, isOn: Binding(get: { ["1", "true"].contains(value ?? setting.value) }, set: { value = $0 ? "1" : "0" }))
            case "secret":
                Text(setting.label).font(.caption).foregroundStyle(.secondary)
                HStack {
                    SecureField(value == Self.clear ? "Will be cleared" : setting.isSet ? "Set. Type to replace" : "Not set", text: Binding(get: { value == Self.clear ? "" : value ?? "" }, set: { value = $0.isEmpty ? nil : $0 }))
                    if setting.isSet && value == nil { Button("Clear", role: .destructive) { value = Self.clear }.buttonStyle(.borderless).font(.footnote) }
                }
            default:
                Text(setting.label).font(.caption).foregroundStyle(.secondary)
                TextField(setting.placeholder ?? "Not set", text: Binding(get: { value ?? setting.value }, set: { value = $0 == setting.value ? nil : $0 }), axis: setting.type == "number" ? .horizontal : .vertical).plainInput()
                    .keyboardType(setting.type == "number" ? .numbersAndPunctuation : .default)
            }
            if let h = setting.help, !h.isEmpty { Text(h).font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true) }
        }.padding(.vertical, 2)
    }
}

/// Every server setting, by section. Settings of outside services are on the Connectors page instead.
struct ServerSettingsView: View {
    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss
    @State private var all: [ServerSetting] = []
    @State private var edits: [String: String] = [:]
    @State private var loaded = false
    @State private var q = ""
    @State private var confirmLeave = false
    @State private var needsRestart = false
    private func shown(_ group: String, advanced: Bool) -> [ServerSetting] {
        all.filter { $0.group == group && ($0.advanced ?? false) == advanced && (q.isEmpty || "\($0.label) \($0.key) \($0.help ?? "") \($0.group)".localizedCaseInsensitiveContains(q)) }
    }
    private var groups: [String] { var out: [String] = []; for s in all where !out.contains(s.group) { out.append(s.group) }; return out }
    private func field(_ s: ServerSetting) -> some View { SettingField(setting: s, value: Binding(get: { edits[s.key] }, set: { edits[s.key] = $0 })) }
    var body: some View {
        Form {
            if !loaded { LoadingRow { await load() } }
            if needsRestart { Section { Button { Task { needsRestart = false; await app.restartServer() } } label: { Label("Restart now to apply the changes", systemImage: "arrow.clockwise") } } }
            ForEach(groups, id: \.self) { g in
                let main = shown(g, advanced: false), more = shown(g, advanced: true)
                if !main.isEmpty || !more.isEmpty {
                    Section(g) {
                        ForEach(main) { field($0) }
                        if !more.isEmpty { if q.isEmpty { DisclosureGroup("Advanced") { ForEach(more) { field($0) } } } else { ForEach(more) { field($0) } } }
                    }
                }
            }
        }
        .navigationTitle("Assistant settings").inlineTitle()
        .searchable(text: $q, prompt: "Filter settings")
        .navigationBarBackButtonHidden(!edits.isEmpty)
        .toolbar { if !edits.isEmpty { ToolbarItem(placement: .topBarLeading) { Button { confirmLeave = true } label: { Image(systemName: "chevron.backward") }.accessibilityLabel("Back") } } }
        .safeAreaInset(edge: .bottom) {
            if !edits.isEmpty {
                HStack {
                    Text("\(edits.count) unsaved").font(.subheadline); Spacer()
                    Button("Discard") { edits = [:] }.buttonStyle(.glass)
                    Button("Save") { Task { await save() } }.buttonStyle(.glassProminent)
                }.padding(.horizontal, 16).padding(.vertical, 10).glassCard(26).padding(.horizontal, 12).padding(.bottom, 6)
            }
        }
        .confirmationDialog("Leave without saving?", isPresented: $confirmLeave, titleVisibility: .visible) { Button("Discard changes", role: .destructive) { edits = [:]; dismiss() } }
        .task { if !loaded { await load() } }
    }
    func load() async { if let api = app.api, let r: SettingsReply = await app.track({ try await api.get("/settings") }) { all = r.settings.filter { $0.connection == nil }; loaded = true } }
    func save() async {
        guard let api = app.api else { return }
        let sent = edits
        if await app.act("Saved. Restart to apply.", { try await api.post("/settings", ["values": sent], method: "PUT") }) != nil { for (k, v) in sent where edits[k] == v { edits[k] = nil }; needsRestart = true; await load() }
    }
}

struct BackupsView: View {
    @Environment(AppModel.self) private var app
    @State private var info: BackupsReply?
    @State private var secrets = true
    @State private var busy = false
    @State private var file: URL?
    @State private var picking = false
    @State private var restoring: URL?
    @State private var restored: String?
    var body: some View {
        List {
            Section {
                Toggle("Include keys and passwords", isOn: $secrets)
                Button { Task { await fetch("/backup/export", ["secrets": secrets ? "1" : "0"], name: "assistant-backup-\(Date().formatted(.iso8601.year().month().day())).backup") } } label: { Label("Download a backup", systemImage: "square.and.arrow.down") }
                Button { Task { await run() } } label: { Label("Save one on the server now", systemImage: "externaldrive.badge.plus") }
                Button { picking = true } label: { Label("Restore from a file…", systemImage: "arrow.counterclockwise") }
            } footer: { Text("One file with everything: messages, items, approvals, connectors, pictures and settings. Keep a file with keys in it private.") }
            Section {
                if let info {
                    if info.backups.isEmpty { Text("None yet").foregroundStyle(.secondary) }
                    ForEach(info.backups) { b in
                        Button { Task { await fetch("/backup/file/\(b.name)", [:], name: b.name) } } label: {
                            HStack {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(b.at.isoDate?.formatted(date: .abbreviated, time: .shortened) ?? b.name).foregroundStyle(.primary)
                                    Text("\(b.kind == "before-restore" ? "safety copy before a restore" : b.kind) · \(ByteCountFormatter.string(fromByteCount: Int64(b.size), countStyle: .file))").font(.caption).foregroundStyle(.secondary)
                                }
                                Spacer(); Image(systemName: "arrow.down.circle")
                            }
                        }.accessibilityHint("Downloads this backup")
                    }
                } else { LoadingRow { await load() } }
            } header: { Text("Saved on the server") } footer: {
                if let info { Text((info.auto ? "A nightly backup runs after \(info.hour):00 and the last \(info.keep) are kept." : "Nightly backup is off. Turn it on in Assistant settings.") + (info.last.map { $0.ok ? "" : " The last attempt failed: \($0.error ?? "unknown error")" } ?? "")) }
            }
        }
        .groupedList().navigationTitle("Backups").inlineTitle().disabled(busy).overlay { if busy { ProgressView().controlSize(.large).padding(30).glassCard() } }
        .task { await load() }.refreshable { await load() }
        .sheet(isPresented: Binding(get: { file != nil }, set: { if !$0 { file = nil } })) {
            if let file {
                VStack(spacing: 16) {
                    Image(systemName: "archivebox.fill").font(.largeTitle).foregroundStyle(.tint); Text(file.lastPathComponent).font(.footnote).multilineTextAlignment(.center)
                    ShareLink(item: file) { Label("Save or share", systemImage: "square.and.arrow.up").frame(maxWidth: .infinity, minHeight: 32) }.buttonStyle(.glassProminent)
                }.padding(24).presentationDetents([.height(230)])
            }
        }
        .fileImporter(isPresented: $picking, allowedContentTypes: [.data]) { r in if case .success(let u) = r { restoring = u } }
        .alert("Replace everything with this backup?", isPresented: Binding(get: { restoring != nil }, set: { if !$0 { restoring = nil } }), presenting: restoring) { u in
            Button("Restore", role: .destructive) { Task { await restore(u) } }; Button("Cancel", role: .cancel) {}
        } message: { u in Text("“\(u.lastPathComponent)” replaces ALL current messages, items, approvals, connectors, pictures and settings. A safety copy of what is there now is saved first.") }
        .alert("Backup restored", isPresented: Binding(get: { restored != nil }, set: { if !$0 { restored = nil } })) { Button("Restart now") { Task { await app.restartServer(); await load() } }; Button("Later", role: .cancel) {} } message: { Text(restored ?? "") }
    }
    func load() async { if let api = app.api, let r: BackupsReply = await app.track({ try await api.get("/backup/list") }) { info = r } }
    func run() async { guard let api = app.api else { return }; busy = true; defer { busy = false }; _ = await app.act("Backup saved") { try await api.post("/backup/run") }; await load() }
    func fetch(_ path: String, _ q: [String: String], name: String) async {
        guard let api = app.api else { return }
        busy = true; defer { busy = false }
        guard let data = await app.act(nil, { try await api.bytes(path, q, timeout: 120) }) else { return }
        let u = FileManager.default.temporaryDirectory.appendingPathComponent(name)
        do { try data.write(to: u, options: .completeFileProtection); file = u } catch { app.fail("Couldn't save the file: \(error.localizedDescription)") }
    }
    func restore(_ u: URL) async {
        guard let api = app.api else { return }
        busy = true; defer { busy = false }
        let ok = u.startAccessingSecurityScopedResource(); defer { if ok { u.stopAccessingSecurityScopedResource() } }
        guard let data = try? Data(contentsOf: u) else { app.fail("Couldn't read that file."); return }
        struct R: Decodable { var counts: [String: Int]? }
        guard let out = await app.act(nil, { try await api.postRaw("/backup/import", data) }) else { return }
        let c = (try? JSONDecoder().decode(R.self, from: out))?.counts ?? [:]
        restored = "\(c["items"] ?? 0) items, \(c["messages"] ?? 0) messages and \(c["connectors"] ?? 0) connectors. Restart so the restored settings take effect."
        await load()
    }
}
private struct ConnectViewInline: View {
    @Environment(AppModel.self) private var app
    @State private var url = ""; @State private var token = ""; @State private var message: String?; @State private var ok = false
    var body: some View {
        TextField("Server address", text: $url).plainInput(keyboard: .url)
        SecureField("New token (leave empty to keep)", text: $token)
        Button("Save & test") { Task { await go() } }.disabled(url.isEmpty)
        if let message { Text(message).font(.footnote).foregroundStyle(ok ? .green : .red) }
    }
    func go() async {
        let t = token.isEmpty ? app.token : token
        guard let base = AppModel.normalize(url) else { message = "Not a valid address."; return }
        do { let _: CodeStatus = try await API(base: base, token: t).get("/code/status", timeout: 10); app.serverURL = url; app.token = t; token = ""; ok = true; message = "Saved."; app.online = true }
        catch { ok = false; message = error.localizedDescription }
    }
}
