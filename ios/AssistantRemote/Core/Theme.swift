import SwiftUI

/// The accent colours the web UI offers.
enum Accent: String, CaseIterable, Identifiable {
    case blue = "Blue", teal = "Teal", green = "Green", lime = "Lime", orange = "Orange", slate = "Slate"
    var id: String { rawValue }
    var color: Color {
        switch self {
        case .blue: Color(hex: 0x1E6FD9); case .teal: Color(hex: 0x00897B); case .green: Color(hex: 0x2E7D32)
        case .lime: Color(hex: 0x7A9A00); case .orange: Color(hex: 0xE8761A); case .slate: Color(hex: 0x5B6B7A)
        }
    }
}
extension Color {
    init(hex: UInt32) { self.init(red: Double(hex >> 16 & 255) / 255, green: Double(hex >> 8 & 255) / 255, blue: Double(hex & 255) / 255) }
    static var brand: Color { (Accent(rawValue: UserDefaults.standard.string(forKey: "accent") ?? "") ?? .blue).color }
}
