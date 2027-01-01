import SwiftUI
import Charts
import PhotosUI
import UniformTypeIdentifiers

struct UsageView: View {
    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss
    @State private var plan: PlanUsage?
    @State private var usage: UsageOverview?
    @State private var days = 14
    @State private var loadingPlan = false
    @State private var entries: [ManualUsage] = []
    @State private var editing: ManualUsage?
    @State private var pictures: [UsagePicture] = []
    @State private var picked: [PhotosPickerItem] = []

    var body: some View {
        List {
            Section("Plan limits") {
                if let d = plan?.data {
                    ForEach(d.sections) { s in
                        VStack(alignment: .leading, spacing: 6) {
                            HStack { Text(s.label); Spacer(); Text("\(s.percent)%").monospacedDigit().foregroundStyle(.secondary) }
                            Gauge(value: Double(min(100, s.percent)), in: 0...100) { EmptyView() }.tint(s.percent > 85 ? .red : s.percent > 60 ? .orange : .green)
                            if !s.resets.isEmpty { Text("Resets \(s.resets)").font(.caption).foregroundStyle(.secondary) }
                        }.padding(.vertical, 2)
                    }
                } else if let e = plan?.error { Text(e).font(.footnote).foregroundStyle(.secondary) }
                else { HStack { ProgressView(); Text("Reading Claude Code's /usage…").font(.footnote).foregroundStyle(.secondary) } }
                Button { Task { await loadPlan(force: true) } } label: { Label("Refresh limits", systemImage: "arrow.clockwise") }.disabled(loadingPlan)
            }
            Section {
                ForEach(entries) { e in
                    Button { editing = e } label: {
                        VStack(alignment: .leading) {
                            Text(e.device.isEmpty ? "Entered by hand" : e.device).foregroundStyle(.primary)
                            Text("\(e.day) · \(e.model) · \(compact(e.input + e.output + e.cacheRead + e.cacheWrite)) tokens").font(.caption).foregroundStyle(.secondary)
                        }
                    }
                    .swipeActions { Button("Remove", role: .destructive) { Task { await removeEntry(e) } } }
                }
                Button { editing = ManualUsage() } label: { Label("Add usage", systemImage: "plus") }
            } header: { Text("Entered by hand") } footer: { Text("Tokens used somewhere this server can't see. They count in the totals. Tap one to edit it, swipe to remove it.") }
            Section {
                ForEach(pictures) { p in
                    HStack(spacing: 12) {
                        ServerFile(path: p.path)
                        VStack(alignment: .leading) { Text(p.name).lineLimit(2); Text(Date(timeIntervalSince1970: p.at / 1000).formatted(date: .abbreviated, time: .shortened)).font(.caption).foregroundStyle(.secondary) }
                    }
                    .swipeActions { Button("Delete", role: .destructive) { Task { await removePicture(p) } } }
                }
                PhotosPicker(selection: $picked, matching: .images) { Label("Upload pictures", systemImage: "square.and.arrow.up") }
            } header: { Text("Usage pictures") } footer: { Text("Screenshots of usage on your other devices. Tap one to view or save it.") }
            if let u = usage {
                Section("Estimated spend") {
                    row("Today", u.today); row("Last 7 days", u.week); row("All time", u.total)
                }
                Section {
                    Picker("Range", selection: $days) { Text("7d").tag(7); Text("14d").tag(14); Text("30d").tag(30) }.pickerStyle(.segmented)
                    Chart(u.days) { d in BarMark(x: .value("Day", String(d.day.suffix(5))), y: .value("Cost", d.cost)).foregroundStyle(.tint) }
                        .frame(height: 160)
                        .chartXAxis { AxisMarks(values: .automatic(desiredCount: 5)) }
                } header: { Text("Per day") }
                Section("By project") { ForEach(u.byProject) { g in HStack { Text(g.key); Spacer(); Text(String(format: "$%.2f", g.cost)).monospacedDigit().foregroundStyle(.secondary) } } }
                Section("By model") { ForEach(u.byModel) { g in HStack { Text(g.key); Spacer(); Text(String(format: "$%.2f", g.cost)).monospacedDigit().foregroundStyle(.secondary) } } }
                if let m = u.byMachine, m.count > 1 {
                    Section { ForEach(m) { g in HStack { Text(g.key); Spacer(); Text(String(format: "$%.2f", g.cost)).monospacedDigit().foregroundStyle(.secondary) } } } header: { Text("By machine") } footer: { Text("Other computers report their own Claude Code usage. Plan limits already count every device on your account.") }
                }
                Section("Top sessions") { ForEach(u.sessions) { s in VStack(alignment: .leading) { HStack { Text(s.title.isEmpty ? s.project : s.title).lineLimit(1); Spacer(); Text(String(format: "$%.2f", s.cost)).monospacedDigit() }; Text("\(s.project) · \(compact(s.tokens)) tokens").font(.caption).foregroundStyle(.secondary) } } }
            } else { ProgressView() }
        }
        .groupedList()
        .navigationTitle("Usage").inlineTitle()
        .toolbar { ToolbarItem(placement: .topBarTrailing) { Button { dismiss() } label: { Text("Done").frame(minWidth: 44, minHeight: 44).contentShape(.rect) } } }
        .task { await loadPlan(force: false) }
        .task { await loadPictures() }
        .task { await loadEntries() }
        .sheet(item: $editing) { e in ManualUsageForm(entry: e) { Task { await loadEntries(); await loadUsage() } } }
        .onChange(of: picked) { _, items in Task { await addPictures(items) } }
        .task(id: days) { await loadUsage() }
        .refreshable { await loadUsage() }
    }
    func row(_ k: String, _ t: UsageTotals) -> some View {
        HStack { Text(k); Spacer(); VStack(alignment: .trailing) { Text(String(format: "$%.2f", t.cost)).monospacedDigit(); Text("\(compact(t.tokens)) tokens").font(.caption).foregroundStyle(.secondary) } }
    }
    func loadPictures() async { if let api = app.api, let l: UsagePictures = await app.track({ try await api.get("/code/usage/pictures") }) { pictures = l.pictures } }
    func addPictures(_ items: [PhotosPickerItem]) async {
        guard !items.isEmpty, let api = app.api else { return }
        defer { picked = [] }
        for (i, item) in items.enumerated() {
            guard var data = try? await item.loadTransferable(type: Data.self) else { app.fail("Couldn't read that picture."); continue }
            // The server takes PNG, JPEG, GIF and WebP; camera photos are usually HEIC.
            if !item.supportedContentTypes.contains(where: { $0.conforms(to: .png) || $0.conforms(to: .jpeg) }), let jpeg = UIImage(data: data)?.jpegData(compressionQuality: 0.9) { data = jpeg }
            _ = await app.act(nil) { try await api.upload("/code/usage/pictures", name: "usage-\(Int(Date().timeIntervalSince1970))-\(i)", data: data) }
        }
        await loadPictures()
    }
    func removePicture(_ p: UsagePicture) async {
        guard let api = app.api else { return }
        _ = await app.act("Deleted") { try await api.delete("/code/usage/pictures/\(p.id)") }
        await loadPictures()
    }
    func loadEntries() async { if let api = app.api, let l: ManualUsageList = await app.track({ try await api.get("/code/usage/manual") }) { entries = l.entries } }
    func removeEntry(_ e: ManualUsage) async {
        guard let api = app.api else { return }
        _ = await app.act("Removed") { try await api.delete("/code/usage/manual/\(e.id)") }
        await loadEntries(); await loadUsage()
    }
    func loadUsage() async { if let api = app.api, let u: UsageOverview = await app.track({ try await api.get("/code/usage", ["days": String(days)]) }) { usage = u } }
    func loadPlan(force: Bool) async {
        guard let api = app.api else { return }
        loadingPlan = true; defer { loadingPlan = false }
        if let p: PlanUsage = await app.track({ try await api.get("/code/usage/plan", force ? ["force": "1"] : [:], timeout: 60) }) { plan = p } else if plan == nil { plan = PlanUsage(error: app.lastError ?? "Couldn't read the plan limits.") }
    }
}

struct ServerView: View {
    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss
    var open: (String) -> Void
    @State private var tmux: [TmuxSession] = []
    @State private var external: [ExternalSession] = []
    @State private var status: CodeStatus?
    @State private var kill: TmuxSession?
    @State private var res: Resources?

    var body: some View {
        List {
            if let s = status {
                Section("Server") {
                    LabeledContent("Projects folder", value: s.root)
                    LabeledContent("Max sessions", value: "\(s.maxSessions)")
                    LabeledContent("tmux", value: s.tmux ? "available" : "missing")
                    LabeledContent("Bypass permissions", value: s.allowBypass ? "allowed" : "off")
                }
            }
            if let res { ResourcesSection(r: res) }
            Section("Claude sessions started outside the app") {
                if external.isEmpty { Text("None found").foregroundStyle(.secondary) }
                ForEach(external) { e in
                    Button { open(e.key) } label: {
                        VStack(alignment: .leading) { Text(e.name ?? e.session ?? e.key).lineLimit(1); Text(e.cwd ?? "").font(.caption).foregroundStyle(.secondary).lineLimit(1) }
                    }
                }
            }
            Section("tmux sessions") {
                ForEach(tmux) { t in
                    HStack { VStack(alignment: .leading) { Text(t.title ?? t.name); Text(t.known ? t.name : "not managed by the app").font(.caption).foregroundStyle(.secondary) }; Spacer()
                        Button(role: .destructive) { kill = t } label: { Text("Stop").frame(minWidth: 32, minHeight: 32) }.buttonStyle(.glass) }
                }
            }
        }
        .groupedList()
        .navigationTitle("Server").inlineTitle()
        .toolbar { ToolbarItem(placement: .topBarTrailing) { Button { dismiss() } label: { Text("Done").frame(minWidth: 44, minHeight: 44).contentShape(.rect) } } }
        .task { await load() }
        .task { while !Task.isCancelled { if let api = app.api, let r: Resources = await app.track({ try await api.get("/code/resources") }) { withAnimation(.smooth(duration: 0.8)) { res = r } }; try? await Task.sleep(for: .seconds(1)) } }
        .refreshable { await load() }
        .confirmationDialog("Stop this tmux session?", isPresented: Binding(get: { kill != nil }, set: { if !$0 { kill = nil } }), titleVisibility: .visible) {
            Button("Stop", role: .destructive) { if let k = kill { Task { await stop(k) } } }
        }
    }
    func load() async {
        guard let api = app.api else { return }
        status = await app.track { try await api.get("/code/status") }
        if let r: TmuxReply = await app.track({ try await api.get("/code/tmux") }) { tmux = r.sessions }
        if let r: ExternalReply = await app.track({ try await api.get("/code/external") }) { external = r.sessions }
    }
    func stop(_ t: TmuxSession) async {
        guard let api = app.api else { return }
        _ = await app.act("Stopped") { try await api.post("/code/tmux/\(t.name)/kill") }; await load()
    }
}

private struct ResourcesSection: View {
    var r: Resources
    var body: some View {
        Section {
            meter("CPU", r.cpu.percent, "\(Int(r.cpu.percent))% of \(r.cpu.threads) threads")
            if r.mem.total > 0 { meter("Memory", (r.mem.total - r.mem.available) / r.mem.total * 100, "\(gb(r.mem.total - r.mem.available)) of \(gb(r.mem.total))") }
            if r.mem.swapTotal > 0 { meter("Swap", (r.mem.swapTotal - r.mem.swapFree) / r.mem.swapTotal * 100, "\(gb(r.mem.swapTotal - r.mem.swapFree)) of \(gb(r.mem.swapTotal))") }
            ForEach(Array(r.gpus.enumerated()), id: \.offset) { _, g in if let b = g.busy { meter(g.name, b, "\(Int(b))%" + (g.temp.map { " · \(Int($0))°C" } ?? "")) } }
            ForEach(Array(r.disks.compactMap { $0 }.enumerated()), id: \.offset) { _, d in if d.total > 0 { meter("Disk \(d.path)", (d.total - d.free) / d.total * 100, "\(gb(d.free)) free of \(gb(d.total))") } }
            if !r.temps.isEmpty { LabeledContent("Temperatures", value: r.temps.map { "\($0.label) \(Int($0.c))°C" }.joined(separator: " · ")) }
        } header: { Text("Resources") } footer: { if !r.cpu.load.isEmpty { Text("Load " + r.cpu.load.map { String(format: "%.2f", $0) }.joined(separator: " / ")) } }
    }
    private func gb(_ n: Double) -> String { let v = n / 1_073_741_824; return String(format: v >= 10 ? "%.0f GB" : "%.1f GB", v) }
    private func meter(_ label: String, _ percent: Double, _ detail: String) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack { Text(label).lineLimit(1); Spacer(); Text(detail).font(.footnote).monospacedDigit().foregroundStyle(.secondary).contentTransition(.numericText()) }
            ProgressView(value: min(100, max(0, percent)), total: 100).tint(percent >= 90 ? .red : percent >= 70 ? .orange : .green)
        }.padding(.vertical, 2)
    }
}

/// Add or change one hand-entered usage figure.
private struct ManualUsageForm: View {
    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss
    let entry: ManualUsage
    let saved: () -> Void
    @State private var date = Date()
    @State private var device = ""
    @State private var model = "Sonnet"
    @State private var counts = ["", "", "", ""]
    private static let labels = ["Input", "Output", "Cache read", "Cache write"]
    private static let day: DateFormatter = { let f = DateFormatter(); f.locale = Locale(identifier: "en_US_POSIX"); f.dateFormat = "yyyy-MM-dd"; return f }()

    var body: some View {
        NavigationStack {
            Form {
                DatePicker("Date", selection: $date, in: ...Date(), displayedComponents: .date)
                TextField("Device or note", text: $device)
                Picker("Model (for the cost)", selection: $model) { ForEach(["Opus", "Sonnet", "Haiku", "Fable"], id: \.self) { Text($0) } }
                Section {
                    ForEach(0..<4, id: \.self) { i in TextField("\(Self.labels[i]) tokens", text: $counts[i]) }
                } footer: { Text("Write 250000, 250k or 1.5M. If you only know one total, put it under Input.") }
            }
            .navigationTitle(entry.id == 0 ? "Add usage" : "Edit usage").inlineTitle()
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) { Button("Save") { Task { await save() } } }
            }
        }
        .onAppear {
            guard entry.id != 0 else { return }
            date = Self.day.date(from: entry.day) ?? Date(); device = entry.device; model = entry.model
            counts = [entry.input, entry.output, entry.cacheRead, entry.cacheWrite].map { $0 == 0 ? "" : String($0) }
        }
    }
    private func count(_ text: String) -> Int? {
        var s = text.lowercased().filter { $0 != "," && !$0.isWhitespace }
        if s.isEmpty { return 0 }
        let scale: Double = s.hasSuffix("k") ? 1e3 : s.hasSuffix("m") ? 1e6 : s.hasSuffix("b") ? 1e9 : 1
        if scale > 1 { s.removeLast() }
        guard let n = Double(s), n >= 0, n * scale <= 1e13 else { return nil }
        return Int((n * scale).rounded())
    }
    private func save() async {
        guard let api = app.api else { return }
        let n = counts.compactMap(count)
        guard n.count == 4 else { app.fail("Write token counts as numbers, like 250000, 250k or 1.5M."); return }
        let body: [String: Any] = ["day": Self.day.string(from: date), "device": device, "model": model, "input": n[0], "output": n[1], "cacheRead": n[2], "cacheWrite": n[3]]
        let path = entry.id == 0 ? "/code/usage/manual" : "/code/usage/manual/\(entry.id)"
        if await app.act("Saved", { try await api.post(path, body, method: entry.id == 0 ? "POST" : "PATCH") }) != nil { saved(); dismiss() }
    }
}
