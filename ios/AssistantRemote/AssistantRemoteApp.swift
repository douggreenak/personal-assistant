import SwiftUI

@main
struct AssistantRemoteApp: App {
    @State private var app = AppModel()
    @AppStorage("appearance") private var appearance = "auto"
    @AppStorage("accent") private var accent = "Blue"
    private var scheme: ColorScheme? { appearance == "light" ? .light : appearance == "dark" ? .dark : nil }
    var body: some Scene {
        WindowGroup {
            RootView().environment(app).notices(app).tint(.brand).preferredColorScheme(scheme)
                .id(accent)   // the accent is read from settings all over the app, so a new one redraws everything
        }
    }
}

struct RootView: View {
    @Environment(AppModel.self) private var app
    var body: some View {
        if app.isConfigured { MainTabs() } else {
            NavigationStack {
                VStack(spacing: 0) {
                    VStack(spacing: 10) {
                        Image(systemName: "terminal.fill").font(.system(size: 44)).foregroundStyle(.tint).padding(22).glassCard(32)
                        Text("Assistant Remote").font(.largeTitle.bold())
                        Text("Control Claude Code and your assistant from anywhere.").foregroundStyle(.secondary).multilineTextAlignment(.center)
                    }.padding(.top, 40).padding(.horizontal)
                    ConnectView()
                }
                .navigationTitle("").inlineTitle()
            }
        }
    }
}

enum AppTab: Hashable { case code, home, items, more, search }

struct MainTabs: View {
    @Environment(AppModel.self) private var app
    @Environment(\.scenePhase) private var phase
    var body: some View {
        @Bindable var app = app
        TabView(selection: $app.tab) {
            Tab("Code", systemImage: "terminal", value: AppTab.code) { CodeHome() }
            Tab("Home", systemImage: "house", value: AppTab.home) { HomeView() }
            Tab("Items", systemImage: "checklist", value: AppTab.items) { ItemsView() }
            Tab("More", systemImage: "ellipsis.circle", value: AppTab.more) { MoreView() }.badge(app.pendingApprovals)
            Tab("Search", systemImage: "magnifyingglass", value: AppTab.search) { SearchView() }
        }
        .minimizeTabBar()
        .task(id: phase) {
            guard phase == .active else { return }
            while !Task.isCancelled {
                if let api = app.api, let r: ApprovalsReply = await app.track({ try await api.get("/approvals") }) { app.pendingApprovals = r.approvals.count }
                try? await Task.sleep(for: .seconds(60))
            }
        }
    }
}

/// Everything that isn't used every hour.
struct MoreView: View {
    @Environment(AppModel.self) private var app
    var body: some View {
        NavigationStack {
            List {
                Section {
                    NavigationLink { ApprovalsView() } label: { Label("Approvals", systemImage: "checkmark.seal") }.badge(app.pendingApprovals)
                    NavigationLink { InboxView() } label: { Label("Inbox", systemImage: "tray") }
                    NavigationLink { WorkflowsView() } label: { Label("Workflows", systemImage: "point.topleft.down.to.point.bottomright.curvepath") }
                }
                Section {
                    NavigationLink { ConnectorsView() } label: { Label("Connectors", systemImage: "puzzlepiece.extension") }
                    NavigationLink { SystemView() } label: { Label("System", systemImage: "waveform.path.ecg") }
                    NavigationLink { SettingsView() } label: { Label("Settings", systemImage: "gearshape") }
                }
            }
            .groupedList().navigationTitle("More")
        }
    }
}
