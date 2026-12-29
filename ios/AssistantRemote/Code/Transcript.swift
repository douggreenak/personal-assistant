import SwiftUI

struct TranscriptView: View {
    @Bindable var model: SessionModel
    @State private var stick = true
    /// Hides tool cards and thinking, like the web UI's toggle.
    var repliesOnly = false
    private var visible: [ChatMsg] { repliesOnly ? model.msgs.filter(\.isReply) : model.msgs }

    var body: some View {
        ScrollViewReader { proxy in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 14) {
                    if model.hasOlder {
                        Button { Task { await model.loadOlder() } } label: { Label("Load earlier messages", systemImage: "arrow.up.circle") }
                            .buttonStyle(.glass).frame(maxWidth: .infinity)
                    }
                    if !model.loadedFirst { HStack { Spacer(); VStack(spacing: 6) { ProgressView("Loading…"); if model.attempts > 0 { Text("try \(model.attempts) · last \(model.lastMs) ms\(model.error.map { " · " + $0 } ?? "")").font(.caption2).foregroundStyle(.tertiary) } }; Spacer() }.padding(.top, 40) }
                    if model.loadedFirst && visible.isEmpty && model.state != .working {
                        ContentUnavailableView(model.msgs.isEmpty ? "No messages yet" : "No replies yet", systemImage: "bubble.left.and.text.bubble.right",
                                               description: Text(model.msgs.isEmpty ? "Say what you want Claude to do." : "Tool activity is hidden. Choose Show all activity in the menu to see it.")).padding(.top, 40)
                    }
                    ForEach(visible) { m in MessageRow(msg: m, results: model.results, repliesOnly: repliesOnly).id(m.id) }
                    if model.state == .working { WorkingRow(text: model.live?.screen?.working) }
                    Color.clear.frame(height: 1).id("bottom")
                }
                .padding(.horizontal, 14).padding(.top, 8)
            }
            .scrollDismissesKeyboard(.interactively)
            .onChange(of: model.msgs.last?.id) { _, _ in if stick && !model.loadedOlder { withAnimation { proxy.scrollTo("bottom") } } }
            .onChange(of: model.state) { _, _ in if stick { withAnimation { proxy.scrollTo("bottom") } } }
            .task(id: model.msgs.isEmpty) { proxy.scrollTo("bottom") }
        }
    }
}

struct WorkingRow: View {
    var text: String?
    var body: some View {
        HStack(spacing: 8) { ProgressView().controlSize(.small); Text(text ?? "Working…").font(.footnote).foregroundStyle(.secondary) }
            .padding(.vertical, 4).accessibilityElement(children: .combine)
    }
}

struct MessageRow: View {
    var msg: ChatMsg
    var results: [String: ToolResult]
    var repliesOnly = false
    var body: some View {
        switch msg {
        case .user(_, _, let text, let command):
            HStack { Spacer(minLength: 40)
                VStack(alignment: .trailing, spacing: 2) {
                    if let command, !command.isEmpty { Text(command).font(.caption.monospaced()).foregroundStyle(.secondary) }
                    let (words, files) = Attachments.split(text)
                    if !files.isEmpty { PictureRow(paths: files) }
                    if !words.isEmpty { Text(words).textSelection(.enabled).padding(.horizontal, 14).padding(.vertical, 10).glassCard(20, tint: .brand).contextMenu { Button { Clipboard.copy(words) } label: { Label("Copy", systemImage: "doc.on.doc") } } }
                }
            }
        case .assistant(_, _, _, let blocks):
            VStack(alignment: .leading, spacing: 10) {
                ForEach(Array(blocks.enumerated()), id: \.offset) { _, b in
                    switch b {
                    case .text(let t):
                        MarkdownText(text: t).contextMenu { Button { Clipboard.copy(t); Haptic.success() } label: { Label("Copy reply", systemImage: "doc.on.doc") } }
                        PictureRow(paths: Attachments.pictures(in: t))
                    case .thinking(let t): if !repliesOnly { ThinkingRow(text: t) }
                    case .tool(let id, let name, let input): if !repliesOnly { ToolCallView(name: name, input: input, result: results[id]) }
                    case .other: EmptyView()
                    }
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        case .note(_, let text):
            Text(text).font(.caption).foregroundStyle(.secondary).frame(maxWidth: .infinity).multilineTextAlignment(.center)
        default: EmptyView()
        }
    }
}

struct ThinkingRow: View {
    var text: String
    @State private var open = false
    var body: some View {
        DisclosureGroup(isExpanded: $open) { Text(text).font(.footnote).foregroundStyle(.secondary).textSelection(.enabled) } label: {
            Label("Thinking", systemImage: "brain").font(.footnote).foregroundStyle(.secondary).frame(minHeight: 44, alignment: .leading).contentShape(.rect)
        }
    }
}

struct ToolCallView: View {
    var name: String
    var input: JSONValue
    var result: ToolResult?
    @State private var open = false

    var summary: String {
        let i = input
        switch name {
        case "Bash": return i["description"]?.string ?? i["command"]?.string ?? "Run command"
        case "Read", "Write", "Edit", "MultiEdit", "NotebookEdit": return (i["file_path"]?.string ?? i["notebook_path"]?.string ?? "").split(separator: "/").suffix(2).joined(separator: "/")
        case "Grep", "Glob": return i["pattern"]?.string ?? ""
        case "WebFetch": return i["url"]?.string ?? ""
        case "WebSearch": return i["query"]?.string ?? ""
        case "Task", "Agent": return i["description"]?.string ?? ""
        case "TodoWrite": return "Update to-dos"
        default: return ""
        }
    }
    var icon: String {
        switch name {
        case "Bash": "terminal"; case "Read": "doc.text"; case "Write", "Edit", "MultiEdit": "pencil.line"
        case "Grep", "Glob", "WebSearch": "magnifyingglass"; case "WebFetch": "globe"; case "TodoWrite": "checklist"
        case "Task", "Agent": "person.2"; default: "wrench.and.screwdriver"
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Button { withAnimation(.snappy) { open.toggle() } } label: {
                HStack(spacing: 8) {
                    Image(systemName: icon).frame(width: 18).foregroundStyle(result?.isError == true ? .red : .brand)
                    Text(name).font(.footnote.weight(.semibold))
                    Text(summary).font(.footnote).foregroundStyle(.secondary).lineLimit(1)
                    if let p = result?.patch { Text("+\(p.added)").font(.caption.monospaced()).foregroundStyle(.green); Text("−\(p.removed)").font(.caption.monospaced()).foregroundStyle(.red) }
                    Spacer(minLength: 0)
                    if result == nil { ProgressView().controlSize(.mini) }
                    else { Image(systemName: open ? "chevron.up" : "chevron.down").font(.caption2).foregroundStyle(.tertiary) }
                }
                .padding(.horizontal, 12).frame(minHeight: 44).contentShape(.rect)
            }.buttonStyle(.plain)
            if open { detail.padding(.horizontal, 10).padding(.bottom, 10).transition(.opacity) }
        }
        .glassCard(14, tint: result?.isError == true ? .red : nil)
    }

    @ViewBuilder var detail: some View {
        VStack(alignment: .leading, spacing: 8) {
            switch name {
            case "Bash": CodeBlock(lang: "bash", text: input["command"]?.string ?? "", maxHeight: 140)
            case "Edit", "MultiEdit":
                if result?.patch == nil {
                    ForEach(Array((name == "Edit" ? [input] : input["edits"]?.array ?? []).enumerated()), id: \.offset) { _, e in
                        CodeBlock(lang: "removed", text: e["old_string"]?.string ?? "", maxHeight: 120, tint: .red)
                        CodeBlock(lang: "added", text: e["new_string"]?.string ?? "", maxHeight: 120, tint: .green)
                    }
                }
            case "Write": CodeBlock(lang: input["file_path"]?.string ?? "file", text: input["content"]?.string ?? "", maxHeight: 200)
            case "TodoWrite":
                if case .array(let todos)? = input["todos"] {
                    ForEach(Array(todos.enumerated()), id: \.offset) { _, t in
                        let done = t["status"]?.string == "completed"
                        Label(t["content"]?.string ?? "", systemImage: done ? "checkmark.circle.fill" : (t["status"]?.string == "in_progress" ? "circle.dotted" : "circle")).font(.footnote).foregroundStyle(done ? .secondary : .primary)
                    }
                }
            default: if case .object = input { CodeBlock(lang: "input", text: input.pretty, maxHeight: 140) }
            }
            if let p = result?.patch, !p.hunks.isEmpty { DiffView(patch: p) }
            else if let result, !result.text.isEmpty { CodeBlock(lang: result.isError ? "error" : "output", text: String(result.text.prefix(6000)), maxHeight: 220, tint: result.isError ? .red : nil) }
            if let result { PictureRow(paths: Attachments.pictures(in: String(result.text.prefix(4000)) + " " + (input["file_path"]?.string ?? ""))) }
            if let r = result, r.interrupted == true || r.truncated != nil || r.text.count > 6000 {
                Text([r.interrupted == true ? "Interrupted" : nil, r.truncated != nil || r.text.count > 6000 ? "Output shortened. The terminal has the rest." : nil].compactMap { $0 }.joined(separator: " · ")).font(.caption).foregroundStyle(.secondary)
            }
        }
    }
}

extension ChatMsg {
    /// Something the owner or Claude said, as opposed to tool activity.
    var isReply: Bool {
        switch self {
        case .user(_, _, _, let command): return (command ?? "").isEmpty
        case .assistant(_, _, _, let blocks): return blocks.contains { if case .text(let t) = $0 { return !t.isEmpty }; return false }
        case .note: return true
        default: return false
        }
    }
}

/// The diff Claude Code recorded, with the file's real line numbers.
struct DiffView: View {
    var patch: Patch
    private struct Line: Identifiable { let id: Int; var number: String; var sign: String; var text: String; var color: Color? }
    private var lines: [Line] {
        var out: [Line] = []
        for h in patch.hunks {
            out.append(Line(id: out.count, number: "", sign: "", text: "@@ line \(h.newStart) @@", color: .blue))
            var old = h.oldStart, new = h.newStart
            for l in h.lines {
                let text = String(l.dropFirst())
                switch l.first {
                case "+": out.append(Line(id: out.count, number: "\(new)", sign: "+", text: text, color: .green)); new += 1
                case "-": out.append(Line(id: out.count, number: "\(old)", sign: "−", text: text, color: .red)); old += 1
                default: out.append(Line(id: out.count, number: "\(new)", sign: " ", text: text, color: nil)); new += 1; old += 1
                }
                if out.count >= 400 { out.append(Line(id: out.count, number: "", sign: "", text: "… the rest is not shown", color: .blue)); return out }
            }
        }
        return out
    }
    var body: some View {
        ScrollView([.vertical, .horizontal]) {
            VStack(alignment: .leading, spacing: 0) {
                ForEach(lines) { l in
                    HStack(spacing: 6) {
                        Text(l.number).foregroundStyle(.secondary).frame(width: 38, alignment: .trailing)
                        Text(l.sign).foregroundStyle(l.color ?? .secondary).frame(width: 10)
                        Text(l.text.isEmpty ? " " : l.text).foregroundStyle(l.color == .blue ? .secondary : .primary).fixedSize()
                    }
                    .padding(.vertical, 1).padding(.trailing, 10).frame(maxWidth: .infinity, alignment: .leading)
                    .background(l.color == nil || l.color == .blue ? .clear : l.color!.opacity(0.15))
                }
            }.font(.system(.caption, design: .monospaced)).padding(.vertical, 6)
        }
        .frame(maxHeight: 300).background(.primary.opacity(0.05), in: .rect(cornerRadius: 12)).textSelection(.enabled)
    }
}

/// Finds the files a message refers to.
enum Attachments {
    private static let picture = try! NSRegularExpression(pattern: #"(?<![\w@/.-])(/(?:[\w.@+-]+/)*[\w.@+-]+\.(?:png|jpe?g|gif|webp|bmp|avif))(?![\w/])"#, options: .caseInsensitive)
    private static let upload = try! NSRegularExpression(pattern: #"@(/\S*/\.claude-uploads/[^\s]+)"#)
    private static func all(_ r: NSRegularExpression, _ s: String) -> [String] {
        var out: [String] = []
        for m in r.matches(in: s, range: NSRange(s.startIndex..., in: s)) { if let x = Range(m.range(at: 1), in: s), !out.contains(String(s[x])) { out.append(String(s[x])) } }
        return out
    }
    static func pictures(in s: String) -> [String] { Array(all(picture, s).filter { !$0.contains("/.claude-uploads/") }.prefix(6)) }
    /// A sent message without its "@/…/.claude-uploads/…" references, and those files.
    static func split(_ s: String) -> (String, [String]) {
        let files = all(upload, s); guard !files.isEmpty else { return (s, []) }
        return (upload.stringByReplacingMatches(in: s, range: NSRange(s.startIndex..., in: s), withTemplate: "").trimmingCharacters(in: .whitespacesAndNewlines), files)
    }
    static func isPicture(_ p: String) -> Bool { ["png", "jpg", "jpeg", "gif", "webp", "bmp", "avif", "heic"].contains((p as NSString).pathExtension.lowercased()) }
    /// The name without the timestamp the server puts in front.
    static func name(_ p: String) -> String { (p as NSString).lastPathComponent.replacingOccurrences(of: #"^\d{10,}-"#, with: "", options: .regularExpression) }
}

struct PictureRow: View {
    var paths: [String]
    var body: some View {
        if !paths.isEmpty { ScrollView(.horizontal, showsIndicators: false) { HStack { ForEach(paths, id: \.self) { ServerFile(path: $0) } } }.fixedSize(horizontal: false, vertical: true) }
    }
}

/// A file on the server: a thumbnail that opens full screen, or a named chip.
struct ServerFile: View {
    @Environment(AppModel.self) private var app
    var path: String
    @State private var image: UIImage?
    @State private var gone = false
    @State private var open = false
    private static let cache = NSCache<NSString, UIImage>()
    var body: some View {
        Group {
            if !Attachments.isPicture(path) { Label(Attachments.name(path), systemImage: "doc").font(.caption).padding(10).background(.primary.opacity(0.07), in: .capsule) }
            else if let image { Button { open = true } label: { Image(uiImage: image).resizable().scaledToFill().frame(width: 120, height: 90).clipShape(.rect(cornerRadius: 12)) }.buttonStyle(.plain).accessibilityLabel("View \(Attachments.name(path))") }
            else if !gone { ProgressView().frame(width: 120, height: 90).background(.primary.opacity(0.06), in: .rect(cornerRadius: 12)) }
        }
        .task(id: path) { await load() }
        .fullScreenCover(isPresented: $open) { if let image { PictureViewer(image: image, name: Attachments.name(path)) } }
    }
    private func load() async {
        guard Attachments.isPicture(path), image == nil, let api = app.api else { return }
        if let c = Self.cache.object(forKey: path as NSString) { image = c; return }
        do { if let i = UIImage(data: try await api.bytes("/code/file", ["path": path])) { Self.cache.setObject(i, forKey: path as NSString); image = i } else { gone = true } }
        catch is CancellationError {} catch { gone = true }   // pictures the server can't show are left out quietly, as on the web
    }
}
private struct PictureViewer: View {
    @Environment(\.dismiss) private var dismiss
    var image: UIImage
    var name: String
    @State private var zoom: CGFloat = 1
    @GestureState private var pinch: CGFloat = 1
    var body: some View {
        NavigationStack {
            GeometryReader { g in
                ScrollView([.horizontal, .vertical]) { Image(uiImage: image).resizable().scaledToFit().frame(width: g.size.width * zoom * pinch, height: g.size.height * zoom * pinch).frame(minWidth: g.size.width, minHeight: g.size.height) }
                    .gesture(MagnifyGesture().updating($pinch) { v, s, _ in s = v.magnification }.onEnded { zoom = min(6, max(1, zoom * $0.magnification)) })
                    .onTapGesture(count: 2) { withAnimation { zoom = zoom > 1 ? 1 : 2.5 } }
            }
            .background(.black).navigationTitle(name).inlineTitle()
            .toolbar {
                ToolbarItem(placement: .topBarLeading) { Button("Done") { dismiss() } }
                ToolbarItem(placement: .topBarTrailing) { ShareLink(item: Image(uiImage: image), preview: SharePreview(name, image: Image(uiImage: image))) }
            }
        }
    }
}
