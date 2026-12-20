import SwiftUI

/// Small Markdown renderer: fenced code blocks, headings, bullet lists, inline styles. Anything else shows as text.
struct MarkdownText: View {
    var text: String
    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            ForEach(Array(blocks.enumerated()), id: \.offset) { _, b in
                switch b {
                case .code(let lang, let body): CodeBlock(lang: lang, text: body)
                case .heading(let level, let s): Text(inline(s)).font(level == 1 ? .title3.bold() : level == 2 ? .headline : .subheadline.bold())
                case .para(let s): Text(inline(s)).font(.body).textSelection(.enabled)
                case .bullets(let items):
                    VStack(alignment: .leading, spacing: 4) {
                        ForEach(Array(items.enumerated()), id: \.offset) { _, s in
                            HStack(alignment: .firstTextBaseline, spacing: 8) { Text("•").foregroundStyle(.secondary); Text(inline(s)).textSelection(.enabled) }
                        }
                    }
                }
            }
        }
    }

    enum Part { case code(String, String), heading(Int, String), para(String), bullets([String]) }
    var blocks: [Part] {
        var out: [Part] = []
        var lines = text.components(separatedBy: "\n")[...]
        var para: [String] = [], list: [String] = []
        func flush() {
            if !para.isEmpty { out.append(.para(para.joined(separator: "\n"))); para = [] }
            if !list.isEmpty { out.append(.bullets(list)); list = [] }
        }
        while let line = lines.popFirst() {
            if line.hasPrefix("```") {
                flush()
                let lang = String(line.dropFirst(3)).trimmingCharacters(in: .whitespaces)
                var code: [String] = []
                while let l = lines.popFirst() { if l.hasPrefix("```") { break }; code.append(l) }
                out.append(.code(lang, code.joined(separator: "\n")))
            } else if let r = line.range(of: #"^#{1,6}\s+"#, options: .regularExpression) {
                flush(); out.append(.heading(line[r].filter { $0 == "#" }.count, String(line[r.upperBound...])))
            } else if let r = line.range(of: #"^\s*([-*]|\d+\.)\s+"#, options: .regularExpression) {
                if !para.isEmpty { out.append(.para(para.joined(separator: "\n"))); para = [] }
                list.append(String(line[r.upperBound...]))
            } else if line.trimmingCharacters(in: .whitespaces).isEmpty { flush() }
            else { if !list.isEmpty { out.append(.bullets(list)); list = [] }; para.append(line) }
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
