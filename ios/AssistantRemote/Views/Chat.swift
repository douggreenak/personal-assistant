import SwiftUI
import PhotosUI

struct ChatLine: Identifiable { let id = UUID(); var mine: Bool; var text: String }

struct ChatView: View {
    @Environment(AppModel.self) private var app
    @State private var lines: [ChatLine] = [ChatLine(mine: false, text: "Tell me something to capture, or ask a question about your messages and files.")]
    @State private var text = ""
    @State private var asking = false
    @State private var busy = false
    @State private var photos: [PhotosPickerItem] = []
    @State private var images: [[String: String]] = []

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                ScrollViewReader { proxy in
                    ScrollView {
                        LazyVStack(spacing: 10) {
                            ForEach(lines) { l in
                                HStack { if l.mine { Spacer(minLength: 40) }
                                    Group { if l.mine { Text(l.text) } else { MarkdownText(text: l.text) } }
                                        .padding(.horizontal, 14).padding(.vertical, 10).glassCard(20, tint: l.mine ? .accentColor : nil)
                                    if !l.mine { Spacer(minLength: 40) } }.id(l.id)
                            }
                            if busy { ProgressView().padding() }
                        }.padding()
                    }
                    .onChange(of: lines.count) { _, _ in if let last = lines.last { withAnimation { proxy.scrollTo(last.id) } } }
                }
                GlassEffectContainer(spacing: 8) {
                    VStack(spacing: 8) {
                        HStack {
                            Picker("Mode", selection: $asking) { Text("Capture").tag(false); Text("Ask").tag(true) }.pickerStyle(.segmented)
                            if !images.isEmpty { Text("\(images.count) 📎").font(.footnote) }
                        }
                        HStack(alignment: .bottom, spacing: 8) {
                            PhotosPicker(selection: $photos, maxSelectionCount: 5, matching: .images) { Image(systemName: "photo").frame(width: 44, height: 44) }.buttonStyle(.glass)
                            TextField(asking ? "Ask a question" : "Say or paste something", text: $text, axis: .vertical).lineLimit(1...5)
                                .padding(.horizontal, 14).padding(.vertical, 10).glassCard(22, interactive: true)
                            Button { Task { await send() } } label: { Image(systemName: "arrow.up").font(.body.weight(.bold)).frame(width: 44, height: 44) }
                                .buttonStyle(.glassProminent).disabled(text.trimmingCharacters(in: .whitespaces).isEmpty || busy)
                        }
                    }.padding(12)
                }
            }
            .navigationTitle("Assistant").inlineTitle()
            .onChange(of: photos) { _, items in Task { await load(items) } }
        }
    }

    func load(_ items: [PhotosPickerItem]) async {
        var out: [[String: String]] = []
        for (i, it) in items.enumerated() { if let d = try? await it.loadTransferable(type: Data.self), d.count < 5_000_000 { out.append(["name": "photo\(i).jpg", "data": d.base64EncodedString()]) } }
        images = out
    }
    func send() async {
        guard let api = app.api else { return }
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines); guard !t.isEmpty else { return }
        lines.append(ChatLine(mine: true, text: t)); text = ""; busy = true; defer { busy = false; images = []; photos = [] }
        var body: [String: Any] = asking ? ["question": t] : ["text": t]
        if !images.isEmpty { body["images"] = images }
        do {
            let r: ResultReply = try await api.post(asking ? "/ask" : "/chat", body, as: ResultReply.self)
            lines.append(ChatLine(mine: false, text: r.answer ?? r.reply ?? r.result ?? "Done.")); Haptic.success()
        } catch { lines.append(ChatLine(mine: false, text: "⚠️ " + error.localizedDescription)); Haptic.warn() }
    }
}
