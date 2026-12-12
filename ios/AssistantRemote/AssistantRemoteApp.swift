import SwiftUI

@main
struct AssistantRemoteApp: App {
    @State private var app = AppModel()
    var body: some Scene {
        WindowGroup {
            RootView().environment(app)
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

struct MainTabs: View {
    var body: some View {
        TabView {
            Tab("Code", systemImage: "terminal") { CodeHome() }
            Tab("Home", systemImage: "house") { HomeView() }
            Tab("Assistant", systemImage: "bubble.left.and.text.bubble.right") { ChatView() }
            Tab("Tickets", systemImage: "ticket") { TicketsView() }
            Tab("Settings", systemImage: "gearshape") { SettingsView() }
        }
        .minimizeTabBar()
    }
}
