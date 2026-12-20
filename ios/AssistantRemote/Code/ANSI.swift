import SwiftUI

/// Turns a tmux capture made with `-e` (text with ANSI colour/style escape codes) into styled text.
/// Colours and bold/italic/underline/reverse are kept; every other escape sequence (cursor moves, titles…) is dropped.
enum ANSI {
    private struct Style { var fg: Color?; var bg: Color?; var bold = false, dim = false, italic = false, underline = false, reverse = false }

    static func render(_ input: String) -> AttributedString {
        var out = AttributedString(), buf = "", style = Style()
        func flush() {
            guard !buf.isEmpty else { return }
            var a = AttributedString(buf); buf = ""
            var fg = style.fg, bg = style.bg
            if style.reverse { let f = fg; fg = bg ?? Color(white: 0.15); bg = f ?? Color(white: 0.92) }
            if style.dim { fg = (fg ?? Color(white: 0.92)).opacity(0.6) }
            if let fg { a.foregroundColor = fg }
            if let bg { a.backgroundColor = bg }
            var intent: InlinePresentationIntent = []
            if style.bold { intent.insert(.stronglyEmphasized) }
            if style.italic { intent.insert(.emphasized) }
            if !intent.isEmpty { a.inlinePresentationIntent = intent }
            if style.underline { a.underlineStyle = .single }
            out += a
        }
        let u = Array(input.unicodeScalars); var i = 0
        while i < u.count {
            let c = u[i]
            if c.value == 0x1B {
                i += 1; guard i < u.count else { break }
                if u[i] == "[" {                                  // CSI: parameters, then one final byte
                    i += 1; var params = ""
                    while i < u.count, !(0x40...0x7E).contains(u[i].value) { params.unicodeScalars.append(u[i]); i += 1 }
                    if i < u.count, u[i] == "m" { flush(); apply(params, &style) }
                    i += 1
                } else if u[i] == "]" {                           // OSC (window title…): up to BEL or ESC \
                    i += 1
                    while i < u.count, u[i].value != 0x07, u[i].value != 0x1B { i += 1 }
                    if i < u.count, u[i].value == 0x1B { i += 1 }
                    i += 1
                } else { i += 1 }                                  // two-byte escape
                continue
            }
            if c == "\n" || c == "\t" || c.value >= 0x20 { buf.unicodeScalars.append(c) }   // drop \r and other controls
            i += 1
        }
        flush()
        return out
    }

    private static func apply(_ params: String, _ s: inout Style) {
        let p = params.split(omittingEmptySubsequences: false, whereSeparator: { $0 == ";" || $0 == ":" }).map { Int($0) ?? 0 }
        var i = 0
        while i < max(p.count, 1) {
            let n = p.isEmpty ? 0 : p[i]
            switch n {
            case 0: s = Style()
            case 1: s.bold = true
            case 2: s.dim = true
            case 3: s.italic = true
            case 4: s.underline = true
            case 7: s.reverse = true
            case 22: s.bold = false; s.dim = false
            case 23: s.italic = false
            case 24: s.underline = false
            case 27: s.reverse = false
            case 30...37: s.fg = base(n - 30)
            case 90...97: s.fg = base(n - 90 + 8)
            case 40...47: s.bg = base(n - 40)
            case 100...107: s.bg = base(n - 100 + 8)
            case 39: s.fg = nil
            case 49: s.bg = nil
            case 38, 48:
                var color: Color?
                if i + 2 < p.count, p[i + 1] == 5 { color = palette(p[i + 2]); i += 2 }
                else if i + 4 < p.count, p[i + 1] == 2 { color = Color(red: Double(p[i + 2]) / 255, green: Double(p[i + 3]) / 255, blue: Double(p[i + 4]) / 255); i += 4 }
                if n == 38 { s.fg = color } else { s.bg = color }
            default: break
            }
            i += 1
        }
    }

    private static let basic: [(Double, Double, Double)] = [
        (85, 85, 85), (205, 49, 49), (13, 188, 121), (229, 229, 16), (36, 114, 200), (188, 63, 188), (17, 168, 205), (229, 229, 229),
        (130, 130, 130), (241, 76, 76), (35, 209, 139), (245, 245, 67), (59, 142, 234), (214, 112, 214), (41, 184, 219), (255, 255, 255),
    ]
    private static func base(_ n: Int) -> Color { let c = basic[max(0, min(15, n))]; return Color(red: c.0 / 255, green: c.1 / 255, blue: c.2 / 255) }
    private static func palette(_ n: Int) -> Color {
        if n < 16 { return base(n) }
        if n >= 232 { let v = Double(8 + 10 * (n - 232)) / 255; return Color(red: v, green: v, blue: v) }
        let l: [Double] = [0, 95, 135, 175, 215, 255], k = n - 16
        return Color(red: l[(k / 36) % 6] / 255, green: l[(k / 6) % 6] / 255, blue: l[k % 6] / 255)
    }
}
