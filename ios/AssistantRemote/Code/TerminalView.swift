import SwiftUI

/// The session's real terminal, refreshed a couple of times a second, with a key row and a line to type into it.
struct TerminalView: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var phase
    var model: SessionModel
    @State private var screen: TermReply?
    @State private var line = ""
    @State private var rendered = AttributedString("Loading…")
    @State private var zoom: CGFloat = 1
    @State private var fitAll = false   // true: shrink so every column is on screen (tiny on a wide terminal)

    var body: some View {
        VStack(spacing: 8) {
            GeometryReader { geo in
                // A monospaced glyph is about 0.6 em wide. The pane can be much wider than a phone (170 columns here), so by default
                // keep the text readable and scroll sideways; "Fit width" shrinks it until every column is on screen.
                let cols = CGFloat(max(20, screen?.cols ?? 80))
                let fit = (geo.size.width - 20) / (cols * 0.605)
                let size = fitAll ? min(20, max(2.5, fit)) : min(20, max(6.5, fit)) * zoom
                ScrollView([.horizontal, .vertical]) {
                    Text(rendered)
                        .font(.system(size: size, design: .monospaced)).lineSpacing(0)
                        .textSelection(.enabled).fixedSize(horizontal: true, vertical: true)
                        .padding(10).frame(minWidth: geo.size.width, minHeight: geo.size.height, alignment: .topLeading)
                }
                .defaultScrollAnchor(.bottomLeading)
            }
            .background(Color(white: 0.11), in: .rect(cornerRadius: 18))
            .foregroundStyle(Color(white: 0.92))
            .clipShape(.rect(cornerRadius: 18))
            .padding(.horizontal, 10)
            KeyRow(model: model).padding(.horizontal, 10)
            HStack(spacing: 8) {
                TextField("Type into the terminal", text: $line).plainInput()
                    .padding(.horizontal, 14).padding(.vertical, 10).glassCard(20, interactive: true)
                    .onSubmit { Task { await submit() } }
                Button { Task { await submit() } } label: { Image(systemName: "return").font(.body.weight(.semibold)).foregroundStyle(.white).frame(width: 44, height: 44).contentShape(.circle).glassEffect(.regular.tint(.brand).interactive(), in: .circle) }.buttonStyle(.plain).accessibilityLabel("Send line")
            }.padding(.horizontal, 10).padding(.bottom, 8)
        }
        .navigationTitle("Terminal").inlineTitle()
        .toolbar {
            ToolbarItem(placement: .topBarLeading) { Button { dismiss() } label: { Text("Done").frame(minWidth: 44, minHeight: 44).contentShape(.rect) } }
            ToolbarItem(placement: .topBarTrailing) {
                Menu { Button("Fit width") { fitAll = true; zoom = 1 }; Button("Readable size") { fitAll = false; zoom = 1 }; Button("Smaller") { fitAll = false; zoom = max(0.6, zoom - 0.15) }; Button("Larger") { fitAll = false; zoom = min(2, zoom + 0.15) } } label: { Image(systemName: "textformat.size").frame(minWidth: 44, minHeight: 44).contentShape(.rect) }
            }
        }
        .task(id: phase) {
            guard phase == .active else { return }
            while !Task.isCancelled { screen = await model.terminal() ?? screen; try? await Task.sleep(for: .seconds(1.2)) }
        }
        .onChange(of: screen?.text) { _, t in
            if let t { rendered = ANSI.render(t) } else if screen?.running == false { rendered = AttributedString("The session is not running.") }
        }
    }
    func submit() async {
        let t = line; line = ""
        await model.keys(t.isEmpty ? ["Enter"] : ["Enter"], text: t.isEmpty ? nil : t)
        screen = await model.terminal() ?? screen
    }
}

struct SessionUsageSheet: View {
    @Environment(\.dismiss) private var dismiss
    var model: SessionModel
    var body: some View {
        List {
            if let u = model.usage {
                Section("This session") {
                    row("Estimated cost", String(format: "$%.2f", u.cost))
                    row("Input", compact(u.input)); row("Output", compact(u.output))
                    row("Cache read", compact(u.cacheRead)); row("Cache write", compact(u.cacheWrite))
                    if let n = u.messages { row("Replies", "\(n)") }
                }
                Section("Context") {
                    if let c = u.context, let p = u.contextPercent {
                        row("In use", "\(compact(c)) tokens · \(p)%")
                        ProgressView(value: Double(p), total: 100).tint(p >= 90 ? .red : p >= 70 ? .orange : .brand)
                    }
                    if let m = u.meta?.compactions, m > 0 { row("Compactions", "\(m)") }
                }
                Section("About") {
                    if let m = u.model { row("Model", m) }
                    if let m = u.meta {
                        if let e = m.effort, !e.isEmpty { row("Effort", e) }
                        if let b = m.branch, !b.isEmpty { row("Branch", b) }
                        if let c = m.cwd, !c.isEmpty { row("Folder", c) }
                        if let v = m.version, !v.isEmpty { row("Claude Code", "v" + v) }
                        if let s = m.startedAt?.isoDate { row("Started", s.formatted(date: .abbreviated, time: .shortened)) }
                        if let t = m.turns, t > 0 { row("Turns", "\(t) · \(Duration.seconds(m.workSeconds ?? 0).formatted(.units(allowed: [.hours, .minutes, .seconds], width: .narrow, maximumUnitCount: 2))) of work") }
                    }
                }
                if let t = u.meta?.tools, !t.isEmpty { Section("Tool calls") { ForEach(t.sorted { $0.value > $1.value }, id: \.key) { row($0.key, "\($0.value)") } } }
                if let f = u.meta?.filesChanged, !f.isEmpty { Section("Files changed") { ForEach(f, id: \.self) { p in Text(p.hasPrefix((u.meta?.cwd ?? "\0") + "/") ? String(p.dropFirst((u.meta?.cwd ?? "").count + 1)) : p).font(.caption.monospaced()) } } }
            } else { ProgressView() }
        }
        .groupedList()
        .navigationTitle("Session details").inlineTitle()
        .toolbar { ToolbarItem(placement: .topBarTrailing) { Button { dismiss() } label: { Text("Done").frame(minWidth: 44, minHeight: 44).contentShape(.rect) } } }
        .task { await model.loadUsage() }
    }
    func row(_ k: String, _ v: String) -> some View { HStack { Text(k); Spacer(); Text(v).multilineTextAlignment(.trailing).textSelection(.enabled).foregroundStyle(.secondary).monospacedDigit() } }
}
