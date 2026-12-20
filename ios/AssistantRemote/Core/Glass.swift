import SwiftUI

// Liquid Glass helpers (iOS 26). Everything that floats over content uses real glass; content itself stays flat so text stays readable.
extension View {
    func glassCard(_ radius: CGFloat = 22, tint: Color? = nil, interactive: Bool = false) -> some View {
        var g = Glass.regular
        if let tint { g = g.tint(tint.opacity(0.35)) }
        if interactive { g = g.interactive() }
        return glassEffect(g, in: .rect(cornerRadius: radius))
    }
    func glassCapsule(tint: Color? = nil, interactive: Bool = false) -> some View {
        var g = Glass.regular
        if let tint { g = g.tint(tint.opacity(0.4)) }
        if interactive { g = g.interactive() }
        return glassEffect(g, in: .capsule)
    }
    /// iOS-only niceties, no-ops elsewhere so the sources also typecheck against the macOS SDK.
    @ViewBuilder func inlineTitle() -> some View {
        #if os(iOS)
        navigationBarTitleDisplayMode(.inline)
        #else
        self
        #endif
    }
    @ViewBuilder func plainInput(keyboard: InputKind = .text) -> some View {
        #if os(iOS)
        textInputAutocapitalization(.never).autocorrectionDisabled().keyboardType(keyboard == .url ? .URL : .default)
        #else
        self
        #endif
    }
    @ViewBuilder func groupedList() -> some View {
        #if os(iOS)
        listStyle(.insetGrouped)
        #else
        self
        #endif
    }
    @ViewBuilder func minimizeTabBar() -> some View {
        #if os(iOS)
        tabBarMinimizeBehavior(.onScrollDown)
        #else
        self
        #endif
    }
}
enum InputKind { case text, url }

enum Haptic {
    static func tap() {
        #if os(iOS)
        UIImpactFeedbackGenerator(style: .light).impactOccurred()
        #endif
    }
    static func success() {
        #if os(iOS)
        UINotificationFeedbackGenerator().notificationOccurred(.success)
        #endif
    }
    static func warn() {
        #if os(iOS)
        UINotificationFeedbackGenerator().notificationOccurred(.warning)
        #endif
    }
}

enum Clipboard {
    static func copy(_ s: String) {
        #if os(iOS)
        UIPasteboard.general.string = s
        #else
        NSPasteboard.general.clearContents(); NSPasteboard.general.setString(s, forType: .string)
        #endif
    }
}

struct StateDot: View {
    var state: SessionState
    var size: CGFloat = 10
    @State private var pulse = false
    var color: Color {
        switch state {
        case .idle: .green
        case .working: .blue
        case .permission, .dialog: .orange
        case .stopped: .gray
        case .unknown: .teal
        }
    }
    var body: some View {
        Circle().fill(color).frame(width: size, height: size)
            .overlay(Circle().stroke(color.opacity(0.5), lineWidth: 2).scaleEffect(pulse && (state == .working || state == .permission) ? 1.9 : 1).opacity(pulse && (state == .working || state == .permission) ? 0 : 0.8))
            .onAppear { withAnimation(.easeOut(duration: 1.4).repeatForever(autoreverses: false)) { pulse = true } }
            .accessibilityLabel(state.label)
    }
}

struct ErrorBanner: View {
    var text: String
    var retry: (() -> Void)?
    var body: some View {
        HStack(spacing: 10) {
            Image(systemName: "wifi.exclamationmark")
            Text(text).font(.footnote).lineLimit(2)
            Spacer(minLength: 0)
            if let retry { Button(action: retry) { Text("Retry").frame(minWidth: 32, minHeight: 32) }.buttonStyle(.glass) }
        }
        .padding(.horizontal, 14).padding(.vertical, 10)
        .glassCard(18, tint: .red)
        .padding(.horizontal)
    }
}

extension String {
    var isoDate: Date? { let f = ISO8601DateFormatter(); f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]; return f.date(from: self) ?? ISO8601DateFormatter().date(from: self) }
    var shortTime: String {
        let f = ISO8601DateFormatter(); f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        let g = ISO8601DateFormatter()
        guard let d = f.date(from: self) ?? g.date(from: self) else { return self }
        return d.formatted(.relative(presentation: .named))
    }
}
extension Date { var isoString: String { let f = ISO8601DateFormatter(); f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]; return f.string(from: self) } }
func compact(_ n: Int) -> String { n >= 1_000_000 ? String(format: "%.1fM", Double(n) / 1e6) : n >= 1000 ? String(format: "%.1fk", Double(n) / 1e3) : String(n) }

#if os(macOS)
// Lets the iOS sources typecheck against the macOS SDK (the app itself only ships on iOS).
extension ToolbarItemPlacement {
    static var topBarLeading: ToolbarItemPlacement { .navigation }
    static var topBarTrailing: ToolbarItemPlacement { .automatic }
    static var bottomBar: ToolbarItemPlacement { .automatic }
}
#endif
