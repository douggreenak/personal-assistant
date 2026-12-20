import SwiftUI

struct TranscriptView: View {
    @Bindable var model: SessionModel
    @State private var stick = true

    var body: some View {
        ScrollViewReader { proxy in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 14) {
                    if model.hasOlder {
                        Button { Task { await model.loadOlder() } } label: { Label("Load earlier messages", systemImage: "arrow.up.circle") }
                            .buttonStyle(.glass).frame(maxWidth: .infinity)
                    }
                    if !model.loadedFirst { HStack { Spacer(); VStack(spacing: 6) { ProgressView("Loading…"); if model.attempts > 0 { Text("try \(model.attempts) · last \(model.lastMs) ms\(model.error.map { " · " + $0 } ?? "")").font(.caption2).foregroundStyle(.tertiary) } }; Spacer() }.padding(.top, 40) }
                    ForEach(model.msgs) { m in MessageRow(msg: m, results: model.results).id(m.id) }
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
    var results: [String: (text: String, isError: Bool)]
    var body: some View {
        switch msg {
        case .user(_, _, let text, let command):
            HStack { Spacer(minLength: 40)
                VStack(alignment: .trailing, spacing: 2) {
                    if let command, !command.isEmpty { Text(command).font(.caption.monospaced()).foregroundStyle(.secondary) }
                    Text(text).textSelection(.enabled).padding(.horizontal, 14).padding(.vertical, 10)
                        .glassCard(20, tint: .accentColor)
                }
            }
        case .assistant(_, _, _, let blocks):
            VStack(alignment: .leading, spacing: 10) {
                ForEach(Array(blocks.enumerated()), id: \.offset) { _, b in
                    switch b {
                    case .text(let t): MarkdownText(text: t)
                    case .thinking(let t): ThinkingRow(text: t)
                    case .tool(let id, let name, let input): ToolCallView(name: name, input: input, result: results[id])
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
    var result: (text: String, isError: Bool)?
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
                    Image(systemName: icon).frame(width: 18).foregroundStyle(result?.isError == true ? .red : .accentColor)
                    Text(name).font(.footnote.weight(.semibold))
                    Text(summary).font(.footnote).foregroundStyle(.secondary).lineLimit(1)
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
            case "Edit":
                CodeBlock(lang: "removed", text: input["old_string"]?.string ?? "", maxHeight: 120, tint: .red)
                CodeBlock(lang: "added", text: input["new_string"]?.string ?? "", maxHeight: 120, tint: .green)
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
            if let result, !result.text.isEmpty { CodeBlock(lang: result.isError ? "error" : "output", text: String(result.text.prefix(6000)), maxHeight: 220, tint: result.isError ? .red : nil) }
        }
    }
}
