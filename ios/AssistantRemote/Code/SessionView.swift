import SwiftUI
import PhotosUI


struct SessionView: View {
    @Environment(AppModel.self) private var app
    @Environment(\.scenePhase) private var phase
    @State var model: SessionModel
    var onDeleted: (() -> Void)?

    @State private var text = ""
    @State private var showTerminal = false
    @State private var showUsage = false
    @State private var showRename = false
    @State private var renameText = ""
    @State private var confirmDelete = false
    @State private var photos: [PhotosPickerItem] = []
    @State private var attached: [String] = []
    @State private var uploading = false
    @State private var showKeys = false
    @State private var pickingPhotos = false
    @State private var pickingFiles = false
    @State private var repliesOnly = true
    private var repliesKey: String { "repliesOnly." + model.prefix }
    @FocusState private var focused: Bool

    var body: some View {
        VStack(spacing: 0) {
            if let e = model.error { ErrorBanner(text: e) { Task { await model.poll() } }.padding(.vertical, 6) }
            TranscriptView(model: model, repliesOnly: repliesOnly)
            bottomStack
        }
        .navigationTitle(model.title.isEmpty ? "Session" : model.title)
        .inlineTitle()
        .toolbar { toolbar }
        .onAppear { repliesOnly = UserDefaults.standard.object(forKey: repliesKey) as? Bool ?? true; if phase == .active { model.beginPolling() } }
        .photosPicker(isPresented: $pickingPhotos, selection: $photos, maxSelectionCount: 4, matching: .images)
        .fileImporter(isPresented: $pickingFiles, allowedContentTypes: [.item], allowsMultipleSelection: true) { r in if case .success(let urls) = r { Task { await attach(files: urls) } } }
        // No stop on disappear: SwiftUI can send a stray onDisappear right after onAppear when a second session opens (it killed the loop before its first request finished). The loop holds the model weakly and ends by itself once the screen is gone.
        .onChange(of: phase) { _, p in if p == .active { model.beginPolling() } else { model.stopPolling() } }
        .sheet(isPresented: $showTerminal) { NavigationStack { TerminalView(model: model) }.notices(app).presentationDetents([.large]) }
        .sheet(isPresented: $showUsage) { NavigationStack { SessionUsageSheet(model: model) }.presentationDetents([.medium, .large]) }
        .alert("Rename session", isPresented: $showRename) {
            TextField("Name", text: $renameText); Button("Save") { Task { await model.rename(renameText) } }; Button("Cancel", role: .cancel) {}
        }
        .confirmationDialog("Delete this session?", isPresented: $confirmDelete, titleVisibility: .visible) {
            Button("Delete", role: .destructive) { Task { await delete() } }
        } message: { Text("It stops the session and removes it from the list. The conversation file stays on the server.") }
        .onChange(of: photos) { _, items in Task { await attach(items) } }
        .syncedDraft(draftKey, text: $text, files: $attached)
    }

    private var draftKey: String { switch model.kind { case .managed(let id): "code:\(id)"; case .external(let k): "ext:\(k)" } }

    // MARK: bottom area: permission prompt, dialog, queue, suggestion, composer
    @ViewBuilder var bottomStack: some View {
        GlassEffectContainer(spacing: 10) {
            VStack(spacing: 10) {
                if let p = model.live?.screen?.permission { PermissionCard(prompt: p, model: model) }
                else if model.state == .dialog, let d = model.live?.dialogText { DialogCard(text: d, model: model) }
                if let q = model.live?.queue, !q.isEmpty { QueueCard(items: q, model: model) }
                if showKeys { KeyRow(model: model).transition(.move(edge: .bottom).combined(with: .opacity)) }
                if let s = model.live?.screen?.suggestion, text.isEmpty, model.state == .idle {
                    Button { text = s; focused = true } label: { Label(s, systemImage: "sparkles").lineLimit(1).font(.footnote) }.buttonStyle(.glass).frame(minHeight: 44)
                }
                if !slashMatches.isEmpty { SlashList(matches: slashMatches) { c in text = "/" + c.bare + " " } }
                if !attached.isEmpty { AttachmentChips(paths: attached) { p in attached.removeAll { $0 == p } } }
                composer
            }
            .padding(.horizontal, 12).padding(.bottom, 8).padding(.top, 6)
        }
    }

    var slashMatches: [SlashCommand] {
        guard text.hasPrefix("/"), !text.contains(" ") else { return [] }
        let q = text.dropFirst().lowercased()
        return Array(model.commands.filter { q.isEmpty || $0.bare.lowercased().hasPrefix(q) }.prefix(6))
    }

    var composer: some View {
        HStack(alignment: .bottom, spacing: 8) {
            Menu {
                Button { pickingPhotos = true } label: { Label("Photos", systemImage: "photo.on.rectangle") }
                Button { pickingFiles = true } label: { Label("Files", systemImage: "folder") }
            } label: {
                Image(systemName: uploading ? "hourglass" : "paperclip").foregroundStyle(.primary).frame(width: 44, height: 44).contentShape(.circle).glassEffect(.regular.interactive(), in: .circle)
            }.buttonStyle(.plain).disabled(uploading).accessibilityLabel("Attach")
            TextField(model.running ? "Message Claude" : "Session stopped", text: $text, axis: .vertical)
                .lineLimit(1...6).focused($focused).accessibilityIdentifier("message")
                .padding(.horizontal, 14).padding(.vertical, 10)
                .glassCard(22, interactive: true)
                .onSubmit { Task { await send() } }
            if model.state == .working {
                Button { Task { await model.interrupt() } } label: { Image(systemName: "stop.fill").foregroundStyle(.white).frame(width: 44, height: 44).contentShape(.circle).glassEffect(.regular.tint(.red).interactive(), in: .circle) }
                    .buttonStyle(.plain).accessibilityLabel("Interrupt")
            }
            Button { Task { await send() } } label: { Image(systemName: "arrow.up").font(.body.weight(.bold)).foregroundStyle(.white).frame(width: 44, height: 44).contentShape(.circle).glassEffect(.regular.tint(canSend ? .brand : .gray).interactive(), in: .circle) }
                .buttonStyle(.plain).disabled(!canSend).opacity(canSend ? 1 : 0.55).accessibilityLabel("Send")
        }
    }
    var canSend: Bool { (!text.trimmingCharacters(in: .whitespaces).isEmpty || !attached.isEmpty) && !model.sending && model.running }

    func send() async {
        var out = text.trimmingCharacters(in: .whitespacesAndNewlines)
        if !attached.isEmpty { out += (out.isEmpty ? "" : " ") + attached.map { "@" + $0 }.joined(separator: " ") }
        guard !out.isEmpty else { return }
        let sent = (text, attached)
        // Only empty what was sent: something typed meanwhile (here or on another device) is the next message.
        if await model.send(out) { if text == sent.0 { text = "" }; attached.removeAll { sent.1.contains($0) } }
    }

    func attach(_ items: [PhotosPickerItem]) async {
        guard !items.isEmpty else { return }
        uploading = true; defer { uploading = false; photos = [] }
        for (i, it) in items.enumerated() {
            guard let data = try? await it.loadTransferable(type: Data.self) else { continue }
            let ext = it.supportedContentTypes.first?.preferredFilenameExtension ?? "jpg"
            if let p = await model.upload(data, name: "photo-\(Int(Date().timeIntervalSince1970))-\(i).\(ext)") { attached.append(p) }
        }
    }

    func attach(files urls: [URL]) async {
        uploading = true; defer { uploading = false }
        for url in urls {
            let ok = url.startAccessingSecurityScopedResource(); defer { if ok { url.stopAccessingSecurityScopedResource() } }
            guard let data = try? Data(contentsOf: url) else { app.fail("Couldn't read \(url.lastPathComponent)."); continue }
            guard data.count <= 50 * 1024 * 1024 else { app.fail("\(url.lastPathComponent) is over 50 MB."); continue }
            if let p = await model.upload(data, name: url.lastPathComponent) { attached.append(p) }
        }
    }

    func delete() async {
        guard case .managed(let id) = model.kind, let api = app.api else { return }
        if await app.act("Deleted", { try await api.delete("/code/sessions/\(id)") }) != nil { onDeleted?() }
    }

    @ToolbarContentBuilder var toolbar: some ToolbarContent {
        ToolbarItem(placement: .topBarTrailing) {
            HStack(spacing: 6) {
                if let p = model.usage?.contextPercent { ContextRing(percent: p) { showUsage = true } }
                StateDot(state: model.state); Text(model.state.label).font(.caption).foregroundStyle(.secondary).lineLimit(1).fixedSize() }
        }
        ToolbarItem(placement: .topBarTrailing) {
            Menu {
                Button { showTerminal = true } label: { Label("Terminal", systemImage: "terminal") }
                Button { withAnimation(.snappy) { showKeys.toggle() } } label: { Label(showKeys ? "Hide keys" : "Show keys", systemImage: "keyboard") }
                Button { repliesOnly.toggle(); UserDefaults.standard.set(repliesOnly, forKey: repliesKey) } label: { Label(repliesOnly ? "Show all activity" : "Show replies only", systemImage: repliesOnly ? "eye" : "eye.slash") }
                Button { showUsage = true } label: { Label("Details & context", systemImage: "chart.bar") }
                if model.isManaged {
                    Divider()
                    if model.running {
                        Button { Task { await model.interrupt() } } label: { Label("Interrupt", systemImage: "stop.circle") }
                        Button { Task { await model.control("restart") } } label: { Label("Restart", systemImage: "arrow.clockwise") }
                        Button(role: .destructive) { Task { await model.control("stop") } } label: { Label("Stop session", systemImage: "power") }
                        Menu("Permission mode") {
                            ForEach(model.modes, id: \.self) { m in Button(modeLabel(m)) { Task { await model.setMode(m) } } }
                        }
                        Menu("Model") { ForEach(["opus", "sonnet", "haiku"], id: \.self) { m in Button(m.capitalized) { Task { await model.setModel(m) } } } }
                    } else {
                        Button { Task { await model.control("start") } } label: { Label("Start (resumes)", systemImage: "play.fill") }
                    }
                    Button { renameText = model.title; showRename = true } label: { Label("Rename", systemImage: "pencil") }
                    Button(role: .destructive) { confirmDelete = true } label: { Label("Delete", systemImage: "trash") }
                }
            } label: { Image(systemName: "ellipsis.circle").frame(minWidth: 44, minHeight: 44).contentShape(.rect) }.accessibilityLabel("Session actions")
        }
    }
}

// MARK: - cards

struct PermissionCard: View {
    var prompt: PermissionPrompt
    var model: SessionModel
    @State private var typing: PermissionOption?
    @State private var words = ""
    @State private var busy = false
    private var ask: AskInfo? { prompt.ask }
    /// Options that mean "let me say it in words" open a text box instead of only pressing the key.
    private func isFreeText(_ o: PermissionOption) -> Bool {
        if ask != nil && o.other != true { return false }
        return o.label.range(of: #"type something|tell claude what to do|something else|chat about this|^other\b|\bother\b\.?$"#, options: [.regularExpression, .caseInsensitive]) != nil
    }
    /// A number pressed while the cursor is in the text row would be typed into it, so move off it first.
    private func keys(_ k: String) -> [String] { ask?.typing == true ? ["Up", k] : [k] }
    private func send(_ o: PermissionOption) async {
        let t = words.trimmingCharacters(in: .whitespacesAndNewlines); guard !t.isEmpty, !busy else { return }
        busy = true; defer { busy = false }
        if await model.answer(option: o.key, text: t, alreadyThere: ask?.typing == true && o.selected) { typing = nil; words = "" }
    }
    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            if let a = ask, a.tabs.count > 1 { steps(a) }
            Label(prompt.question.isEmpty ? "Claude needs your approval" : prompt.question, systemImage: ask == nil ? "hand.raised.fill" : "questionmark.bubble.fill").font(.subheadline.weight(.semibold)).foregroundStyle(.orange)
            if !prompt.detail.isEmpty { CodeBlock(text: prompt.detail, maxHeight: 130) }
            // Long questions scroll; short ones take only the room they need.
            ViewThatFits(in: .vertical) { options; ScrollView { options } }.frame(maxHeight: 340)
            if let o = typing {
                TextField("Tell Claude in your own words", text: $words, axis: .vertical).lineLimit(1...4).padding(10).background(.background.opacity(0.7), in: .rect(cornerRadius: 12))
                HStack { Button("Close") { typing = nil }.buttonStyle(.glass); Spacer(); Button("Send") { Task { await send(o) } }.buttonStyle(.glassProminent).disabled(busy || words.trimmingCharacters(in: .whitespaces).isEmpty) }
            } else { footer }
        }
        .padding(14).glassCard(22, tint: .orange)
        .onChange(of: prompt.question) { _, _ in typing = nil; words = "" }   // the next step starts clean
    }
    private func steps(_ a: AskInfo) -> some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 6) {
                ForEach(Array((a.tabs.map { ($0.done ? "✓ " : "") + $0.label } + ["Submit"]).enumerated()), id: \.offset) { i, t in
                    Text(t).font(.caption.weight(i == a.current ? .bold : .regular)).padding(.horizontal, 10).padding(.vertical, 4)
                        .background(i == a.current ? Color.brand.opacity(0.25) : Color.gray.opacity(0.15), in: .capsule)
                }
            }
        }
    }
    private var options: some View {
        VStack(spacing: 6) {
            ForEach(prompt.options, id: \.key) { o in
                Button { if isFreeText(o) { typing = o } else { Task { await model.keys(keys(o.key)) } } } label: {
                    HStack(alignment: .firstTextBaseline) {
                        if ask?.multi == true, let c = o.checked { Image(systemName: c ? "checkmark.square.fill" : "square") }
                        else { Text("\(o.key)").font(.caption.monospaced()).foregroundStyle(.secondary) }
                        VStack(alignment: .leading, spacing: 2) {
                            Text(o.label).multilineTextAlignment(.leading)
                            if let d = o.description { Text(d).font(.caption).foregroundStyle(.secondary).multilineTextAlignment(.leading) }
                        }
                        Spacer()
                        if ask?.multi != true, o.checked == true { Image(systemName: "checkmark") }
                    }
                    .frame(maxWidth: .infinity)
                }
                .buttonStyle(.glass).buttonBorderShape(.roundedRectangle(radius: 16)).tint(o.selected ? .brand : nil)
                .accessibilityAddTraits(o.checked == true ? .isSelected : [])
            }
        }
    }
    @ViewBuilder private var footer: some View {
        if let s = ask?.submit {
            Button { Task { busy = true; await model.askSubmit(); busy = false } } label: { Text(s == "Next" ? "Next question" : "Submit answer").frame(maxWidth: .infinity) }
                .buttonStyle(.glassProminent).disabled(busy)
        }
        HStack {
            if let a = ask, a.tabs.count > 1, a.current != 0 { Button("Previous question") { Task { await model.keys(a.typing ? ["Up", "Left"] : ["Left"]) } } }
            Spacer()
            Button("Cancel") { Task { await model.keys(["Escape"]) } }
        }.font(.footnote)
    }
}

struct DialogCard: View {
    var text: String
    var model: SessionModel
    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Label("Claude is showing a menu", systemImage: "list.bullet.rectangle").font(.subheadline.weight(.semibold))
            CodeBlock(text: text, maxHeight: 150)
            KeyRow(model: model, compactSet: true)
        }
        .padding(14).glassCard(22)
    }
}

struct QueueCard: View {
    var items: [String]
    var model: SessionModel
    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("Queued — sent when Claude is ready").font(.caption).foregroundStyle(.secondary)
            ForEach(Array(items.enumerated()), id: \.offset) { i, t in
                HStack { Text(t).lineLimit(2).font(.footnote); Spacer(); Button { Task { await model.unqueue(index: i, text: t) } } label: { Image(systemName: "xmark.circle.fill").font(.title3).foregroundStyle(.secondary).frame(width: 44, height: 44).contentShape(.rect) }.buttonStyle(.plain).accessibilityLabel("Remove queued message") }
            }
        }
        .padding(12).frame(maxWidth: .infinity, alignment: .leading).glassCard(16)
    }
}

struct SlashList: View {
    var matches: [SlashCommand]
    var pick: (SlashCommand) -> Void
    var body: some View {
        VStack(spacing: 0) {
            ForEach(matches) { c in
                Button { pick(c) } label: {
                    HStack(alignment: .firstTextBaseline) { Text("/" + c.bare).font(.footnote.monospaced().weight(.semibold)); Text(c.description).font(.caption).foregroundStyle(.secondary).lineLimit(1); Spacer() }
                        .padding(.horizontal, 12).frame(minHeight: 44).contentShape(.rect)
                }.buttonStyle(.plain)
            }
        }.glassCard(16)
    }
}

struct AttachmentChips: View {
    var paths: [String]
    var remove: (String) -> Void
    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack { ForEach(paths, id: \.self) { p in
                HStack(spacing: 4) { Image(systemName: Attachments.isPicture(p) ? "photo" : "doc"); Text(Attachments.name(p)).lineLimit(1).font(.caption)
                    Button { remove(p) } label: { Image(systemName: "xmark").frame(width: 44, height: 44).contentShape(.rect) }.buttonStyle(.plain).accessibilityLabel("Remove attachment") }
                    .padding(.leading, 12).padding(.trailing, 2).frame(minHeight: 44).glassCapsule()
            } }
        }
    }
}

/// The keys Claude Code's own UI uses, for menus and prompts that need more than text.
struct KeyRow: View {
    var model: SessionModel
    var compactSet = false
    private let keys: [(String, String, String?)] = [
        ("return", "Enter", "Enter"), ("escape", "Esc", "Escape"), ("arrow.up", "Up", "Up"), ("arrow.down", "Down", "Down"),
        ("arrow.left", "Left", "Left"), ("arrow.right", "Right", "Right"), ("arrow.right.to.line", "Tab", "Tab"), ("arrow.left.to.line", "⇧Tab", "BTab"),
    ]
    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            GlassEffectContainer(spacing: 6) {
                HStack(spacing: 6) {
                    ForEach(keys, id: \.2) { icon, label, key in
                        Button { Task { await model.keys([key!]) } } label: { Label(label, systemImage: icon).labelStyle(.titleAndIcon).font(.footnote).frame(minWidth: 32, minHeight: 32) }
                            .buttonStyle(.glass)
                    }
                    if !compactSet {
                        ForEach(["y", "n", "1", "2", "3", "C-c"], id: \.self) { k in
                            Button { Task { await model.keys([k]) } } label: { Text(k == "C-c" ? "^C" : k).font(.footnote.monospaced()).frame(minWidth: 32, minHeight: 32) }.buttonStyle(.glass)
                        }
                    }
                }
            }
        }
    }
}

/// How full Claude's context window is.
struct ContextRing: View {
    var percent: Int
    var tap: () -> Void
    var body: some View {
        Button(action: tap) {
            ZStack {
                Circle().stroke(.primary.opacity(0.15), lineWidth: 3)
                Circle().trim(from: 0, to: CGFloat(percent) / 100).stroke(percent >= 90 ? .red : percent >= 70 ? .orange : Color.brand, style: .init(lineWidth: 3, lineCap: .round)).rotationEffect(.degrees(-90))
            }.frame(width: 18, height: 18).padding(8).contentShape(.rect)
        }.buttonStyle(.plain).accessibilityLabel("Context \(percent)% full")
    }
}
