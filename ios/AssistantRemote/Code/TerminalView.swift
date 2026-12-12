import SwiftUI

/// The session's real terminal, refreshed a couple of times a second, with a key row and a line to type into it.
struct TerminalView: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var phase
    var model: SessionModel
    @State private var screen: TermReply?
    @State private var line = ""
    @State private var fontSize: CGFloat = 10

    var body: some View {
        VStack(spacing: 8) {
            ScrollView([.horizontal, .vertical]) {
                Text(screen?.text ?? (screen?.running == false ? "The session is not running." : "Loading…"))
                    .font(.system(size: fontSize, design: .monospaced)).textSelection(.enabled)
                    .padding(10).frame(maxWidth: .infinity, alignment: .leading)
            }
            .background(.black.opacity(0.85), in: .rect(cornerRadius: 18))
            .foregroundStyle(.white)
            .padding(.horizontal, 10)
            KeyRow(model: model).padding(.horizontal, 10)
            HStack(spacing: 8) {
                TextField("Type into the terminal", text: $line).plainInput()
                    .padding(.horizontal, 14).padding(.vertical, 10).glassCard(20, interactive: true)
                    .onSubmit { Task { await submit() } }
                Button { Task { await submit() } } label: { Image(systemName: "return").frame(width: 40, height: 40) }.buttonStyle(.glassProminent).accessibilityLabel("Send line")
            }.padding(.horizontal, 10).padding(.bottom, 8)
        }
        .navigationTitle("Terminal").inlineTitle()
        .toolbar {
            ToolbarItem(placement: .topBarLeading) { Button("Done") { dismiss() } }
            ToolbarItem(placement: .topBarTrailing) {
                Menu { Button("Smaller") { fontSize = max(7, fontSize - 1) }; Button("Larger") { fontSize = min(18, fontSize + 1) } } label: { Image(systemName: "textformat.size") }
            }
        }
        .task(id: phase) {
            guard phase == .active else { return }
            while !Task.isCancelled { screen = await model.terminal() ?? screen; try? await Task.sleep(for: .seconds(1.2)) }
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
                    if let c = u.context { row("Context in use", compact(c) + " tokens") }
                    if let m = u.model { row("Model", m) }
                }
            } else { ProgressView() }
        }
        .groupedList()
        .navigationTitle("Usage").inlineTitle()
        .toolbar { ToolbarItem(placement: .topBarTrailing) { Button("Done") { dismiss() } } }
        .task { await model.loadExtras() }
    }
    func row(_ k: String, _ v: String) -> some View { HStack { Text(k); Spacer(); Text(v).foregroundStyle(.secondary).monospacedDigit() } }
}
