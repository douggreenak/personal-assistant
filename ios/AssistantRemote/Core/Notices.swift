import SwiftUI

struct Notice: Equatable, Identifiable { let id = UUID(); var text: String; var isError = false }

private struct NoticeOverlay: ViewModifier {
    var app: AppModel
    func body(content: Content) -> some View {
        content.overlay(alignment: .top) {
            if let n = app.notice {
                Button { app.notice = nil } label: {
                    HStack(spacing: 10) {
                        Image(systemName: n.isError ? "exclamationmark.triangle.fill" : "checkmark.circle.fill").foregroundStyle(n.isError ? .red : .green)
                        Text(n.text).font(.subheadline).foregroundStyle(.primary).multilineTextAlignment(.leading).lineLimit(5)
                    }
                    .padding(.horizontal, 16).padding(.vertical, 12).glassCard(20, tint: n.isError ? .red : nil)
                }
                .buttonStyle(.plain).padding(.horizontal).padding(.top, 4)
                .transition(.move(edge: .top).combined(with: .opacity))
                .accessibilityHint("Dismisses this message")
                .task(id: n.id) {
                    try? await Task.sleep(for: .seconds(n.isError ? 6 : 2.5))
                    if !Task.isCancelled, app.notice?.id == n.id { app.notice = nil }
                }
            }
        }
        .animation(.snappy, value: app.notice)
    }
}
extension View {
    /// Shows the app's messages here. Used on the root and again on every sheet, because a sheet covers the root.
    func notices(_ app: AppModel) -> some View { modifier(NoticeOverlay(app: app)) }
}

/// What a list shows before it has anything: a spinner, or why it couldn't load.
struct LoadingRow: View {
    @Environment(AppModel.self) private var app
    var retry: () async -> Void
    var body: some View {
        if let e = app.lastError {
            ContentUnavailableView { Label("Couldn't load this", systemImage: "wifi.exclamationmark") } description: { Text(e) } actions: { Button("Try again") { Task { await retry() } }.buttonStyle(.glassProminent) }
        } else { ProgressView().frame(maxWidth: .infinity, minHeight: 80) }
    }
}

/// A small icon and text that stay close together (a plain Label in a list row leaves a wide gap).
struct TightLabel: LabelStyle { func makeBody(configuration c: Configuration) -> some View { HStack(spacing: 4) { c.icon; c.title } } }

struct Chip: View {
    var text: String
    var color: Color = .secondary
    var body: some View { Text(text).font(.caption.weight(.medium)).foregroundStyle(color).padding(.horizontal, 8).padding(.vertical, 3).background(color.opacity(0.14), in: .capsule).lineLimit(1) }
}

/// A horizontally scrolling row of choices, for filters that don't fit a segmented control.
struct ChipPicker<T: Hashable>: View {
    var label: String
    var options: [(T, String)]
    @Binding var selection: T
    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                ForEach(options, id: \.0) { value, text in
                    let on = value == selection
                    Button { selection = value; Haptic.tap() } label: {
                        Text(text).font(.subheadline.weight(on ? .semibold : .regular)).foregroundStyle(on ? Color.white : .primary)
                            .padding(.horizontal, 14).frame(minHeight: 36).background(on ? Color.brand : Color.primary.opacity(0.07), in: .capsule).frame(minHeight: 44).contentShape(.rect)
                    }
                    .buttonStyle(.plain).accessibilityAddTraits(on ? .isSelected : [])
                }
            }.padding(.horizontal, 16)
        }
        .accessibilityElement(children: .contain).accessibilityLabel(label)
        .listRowInsets(.init()).listRowBackground(Color.clear).listRowSeparator(.hidden)
    }
}

struct OfflineSection: View {
    @Environment(AppModel.self) private var app
    var retry: () async -> Void
    var body: some View {
        if let e = app.lastError, !app.online { Section { ErrorBanner(text: e) { Task { await retry() } } }.listRowBackground(Color.clear).listRowInsets(.init()) }
    }
}
