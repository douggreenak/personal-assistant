import SwiftUI

/// Small Markdown renderer: code blocks, headings, lists, quotes, tables, inline styles. Anything else shows as text.
struct MarkdownText: View {
    var text: String
    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            ForEach(Array(blocks.enumerated()), id: \.offset) { _, b in
                switch b {
                case .code(let lang, let body): CodeBlock(lang: lang, text: body)
                case .heading(let level, let s): Text(inline(s)).font(level == 1 ? .title3.bold() : level == 2 ? .headline : .subheadline.bold())
                case .para(let s): Text(inline(s)).font(.body).textSelection(.enabled)
                case .list(let items):
                    VStack(alignment: .leading, spacing: 5) {
                        ForEach(Array(items.enumerated()), id: \.offset) { _, it in
                            HStack(alignment: .firstTextBaseline, spacing: 8) { Text(it.marker).foregroundStyle(.secondary).monospacedDigit(); Text(inline(it.text)).textSelection(.enabled) }.padding(.leading, CGFloat(it.depth) * 18)
                        }
                    }
                case .quote(let s): Text(inline(s)).foregroundStyle(.secondary).textSelection(.enabled).padding(.leading, 12).overlay(alignment: .leading) { Capsule().fill(Color.brand.opacity(0.6)).frame(width: 3) }
                case .rule: Divider()
                case .table(let head, let rows): table(head, rows)
                }
            }
        }
    }
    private func table(_ head: [String], _ rows: [[String]]) -> some View {
        ScrollView(.horizontal) {
            Grid(alignment: .topLeading, horizontalSpacing: 16, verticalSpacing: 8) {
                GridRow { ForEach(Array(head.enumerated()), id: \.offset) { _, c in Text(inline(c)).bold() } }
                Divider().gridCellUnsizedAxes(.horizontal)
                ForEach(Array(rows.enumerated()), id: \.offset) { _, r in GridRow { ForEach(0..<head.count, id: \.self) { c in Text(inline(c < r.count ? r[c] : "")).frame(maxWidth: 260, alignment: .leading) } } }
            }.font(.subheadline).padding(12)
        }.background(.primary.opacity(0.05), in: .rect(cornerRadius: 12))
    }

    struct ListItem { var marker: String; var depth: Int; var text: String }
    enum Part { case code(String, String), heading(Int, String), para(String), list([ListItem]), quote(String), rule, table([String], [[String]]) }
    private static func cells(_ l: String) -> [String] {
        var t = l.trimmingCharacters(in: .whitespaces); if t.hasPrefix("|") { t.removeFirst() }; if t.hasSuffix("|") { t.removeLast() }
        return t.replacingOccurrences(of: "\\|", with: "\u{1}").components(separatedBy: "|").map { $0.replacingOccurrences(of: "\u{1}", with: "|").trimmingCharacters(in: .whitespaces) }
    }
    var blocks: [Part] {
        var out: [Part] = []
        var lines = text.components(separatedBy: "\n")[...]
        var para: [String] = [], list: [ListItem] = [], quote: [String] = []
        func flush() {
            if !para.isEmpty { out.append(.para(para.joined(separator: "\n"))); para = [] }
            if !list.isEmpty { out.append(.list(list)); list = [] }
            if !quote.isEmpty { out.append(.quote(quote.joined(separator: "\n"))); quote = [] }
        }
        while let line = lines.popFirst() {
            let trimmed = line.trimmingCharacters(in: .whitespaces)
            if trimmed.hasPrefix("```") {
                flush()
                let lang = String(trimmed.dropFirst(3)).trimmingCharacters(in: .whitespaces)
                var code: [String] = []
                while let l = lines.popFirst() { if l.trimmingCharacters(in: .whitespaces).hasPrefix("```") { break }; code.append(l) }
                out.append(.code(lang, code.joined(separator: "\n")))
            } else if trimmed.isEmpty { flush() }
            else if let r = line.range(of: #"^#{1,6}\s+"#, options: .regularExpression) {
                flush(); out.append(.heading(line[r].filter { $0 == "#" }.count, String(line[r.upperBound...])))
            } else if trimmed.range(of: #"^([-*_])(\s*\1){2,}$"#, options: .regularExpression) != nil { flush(); out.append(.rule) }
            else if trimmed.hasPrefix(">") { if quote.isEmpty { flush() }; quote.append(String(trimmed.dropFirst()).trimmingCharacters(in: .whitespaces)) }
            else if trimmed.contains("|"), let next = lines.first, next.contains("-"), next.range(of: #"^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$"#, options: .regularExpression) != nil, Self.cells(next).count == Self.cells(line).count {
                flush(); lines.removeFirst()
                var rows: [[String]] = []
                while let l = lines.first, l.contains("|") { rows.append(Self.cells(l)); lines.removeFirst() }
                out.append(.table(Self.cells(line), rows))
            } else if let r = line.range(of: #"^\s*([-*+]|\d+[.)])\s+"#, options: .regularExpression) {
                if list.isEmpty { flush() }
                let mark = line[r].trimmingCharacters(in: .whitespaces), indent = line.prefix { $0 == " " || $0 == "\t" }.reduce(0) { $0 + ($1 == "\t" ? 4 : 1) }
                list.append(ListItem(marker: mark.first!.isNumber ? mark : "•", depth: min(4, (indent + 1) / 2 - (indent > 3 ? 1 : 0)), text: String(line[r.upperBound...])))
            } else if !list.isEmpty, line.hasPrefix(" ") { list[list.count - 1].text += "\n" + trimmed }   // a list item that runs on
            else { if para.isEmpty { flush() }; para.append(line) }
        }
        flush()
        return out
    }
    func inline(_ s: String) -> AttributedString {
        (try? AttributedString(markdown: s, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))) ?? AttributedString(s)
    }
}

struct CodeBlock: View {
    var lang: String = ""
    var text: String
    var maxHeight: CGFloat? = 260
    var tint: Color? = nil
    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if !lang.isEmpty {
                HStack { Text(lang).font(.caption2.monospaced()).foregroundStyle(.secondary); Spacer()
                    Button { Clipboard.copy(text); Haptic.success() } label: { Image(systemName: "doc.on.doc").font(.caption).frame(width: 44, height: 44).contentShape(.rect) }.buttonStyle(.plain).accessibilityLabel("Copy code") }
                    .padding(.leading, 10).padding(.trailing, 2)
            }
            ScrollView([.vertical, .horizontal]) {
                Text(text.isEmpty ? " " : text).font(.system(.footnote, design: .monospaced)).textSelection(.enabled)
                    .padding(10).frame(maxWidth: .infinity, alignment: .leading)
            }
            .frame(maxHeight: maxHeight)
        }
        .background((tint ?? .primary).opacity(0.07), in: .rect(cornerRadius: 12))
    }
}
