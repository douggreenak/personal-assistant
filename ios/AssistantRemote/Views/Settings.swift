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
    @State private var confirmOut = false
    var body: some View {
        NavigationStack {
            Form {
                Section("Server") { LabeledContent("Address", value: app.serverURL); LabeledContent("Status", value: app.online ? "Reachable" : "Offline") }
                Section("Change connection") { ConnectViewInline() }
                Section { Button("Sign out", role: .destructive) { confirmOut = true } }
                Section { LabeledContent("Version", value: Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "1.0") }
            }
            .navigationTitle("Settings")
            .confirmationDialog("Remove the saved token from this device?", isPresented: $confirmOut, titleVisibility: .visible) { Button("Sign out", role: .destructive) { app.signOut() } }
        }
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
        do { let _: CodeStatus = try await API(base: base, token: t).get("/code/status", timeout: 10); app.serverURL = url; app.token = t; token = ""; ok = true; message = "Saved." }
        catch { ok = false; message = error.localizedDescription }
    }
}
