import Foundation

// MARK: - Loose JSON (tool inputs are arbitrary)
enum JSONValue: Decodable, Hashable, Sendable {
    case string(String), number(Double), bool(Bool), array([JSONValue]), object([String: JSONValue]), null
    init(from d: Decoder) throws {
        let c = try d.singleValueContainer()
        if c.decodeNil() { self = .null }
        else if let v = try? c.decode(Bool.self) { self = .bool(v) }
        else if let v = try? c.decode(Double.self) { self = .number(v) }
        else if let v = try? c.decode(String.self) { self = .string(v) }
        else if let v = try? c.decode([JSONValue].self) { self = .array(v) }
        else if let v = try? c.decode([String: JSONValue].self) { self = .object(v) }
        else { self = .null }
    }
    var string: String? { if case .string(let s) = self { return s }; return nil }
    subscript(key: String) -> JSONValue? { if case .object(let o) = self { return o[key] }; return nil }
    var pretty: String {
        switch self {
        case .string(let s): return s
        case .number(let n): return n == n.rounded() ? String(Int(n)) : String(n)
        case .bool(let b): return b ? "true" : "false"
        case .null: return "null"
        case .array(let a): return a.map(\.pretty).joined(separator: ", ")
        case .object(let o): return o.sorted { $0.key < $1.key }.map { "\($0.key): \($0.value.pretty)" }.joined(separator: "\n")
        }
    }
}

// MARK: - Code tab
struct CodeStatus: Decodable {
    var enabled: Bool
    var tmux: Bool
    var root: String
    var maxSessions: Int
    var allowBypass: Bool
    var modes: [String]
    var keys: [String]
}

struct CodeSession: Decodable, Identifiable, Hashable {
    var id: String
    var projectId: String
    var title: String
    var aiTitle: String
    var model: String
    var permissionMode: String
    var createdAt: String
    var startedAt: String?
    var desired: Bool
    var running: Bool?
    var state: String?
    var displayTitle: String { aiTitle.isEmpty ? title : aiTitle }
    var liveState: SessionState { SessionState(raw: state ?? "stopped") }
}

struct CodeProject: Decodable, Identifiable, Hashable {
    var id: String
    var name: String
    var path: String
    var rel: String
    var sessions: [CodeSession]
}
struct ProjectsReply: Decodable { var projects: [CodeProject] }

enum SessionState: Hashable {
    case idle, working, permission, dialog, stopped, unknown
    init(raw: String) {
        switch raw {
        case "idle": self = .idle
        case "working": self = .working
        case "permission": self = .permission
        case "dialog": self = .dialog
        case "stopped": self = .stopped
        default: self = .unknown
        }
    }
    var label: String {
        switch self {
        case .idle: "Ready"; case .working: "Working"; case .permission: "Needs you"
        case .dialog: "Question"; case .stopped: "Stopped"; case .unknown: "Running"
        }
    }
}

struct PermissionOption: Decodable, Hashable { var key: String; var label: String; var selected: Bool }
struct PermissionPrompt: Decodable, Hashable { var question: String; var detail: String; var options: [PermissionOption] }
struct ScreenInfo: Decodable, Hashable {
    var state: String
    var working: String?
    var permission: PermissionPrompt?
    var mode: String?
    var hint: String?
    var suggestion: String?
}

struct Usage: Decodable, Hashable { var input: Int; var output: Int; var cacheRead: Int; var cacheWrite: Int }

enum Block: Decodable, Hashable {
    case text(String)
    case thinking(String)
    case tool(id: String, name: String, input: JSONValue)
    case other
    private enum K: String, CodingKey { case type, text, id, name, input }
    init(from d: Decoder) throws {
        let c = try d.container(keyedBy: K.self)
        switch (try? c.decode(String.self, forKey: .type)) ?? "" {
        case "text": self = .text((try? c.decode(String.self, forKey: .text)) ?? "")
        case "thinking": self = .thinking((try? c.decode(String.self, forKey: .text)) ?? "")
        case "tool": self = .tool(id: (try? c.decode(String.self, forKey: .id)) ?? UUID().uuidString, name: (try? c.decode(String.self, forKey: .name)) ?? "tool", input: (try? c.decode(JSONValue.self, forKey: .input)) ?? .null)
        default: self = .other
        }
    }
}

/// One entry of the conversation, read from Claude Code's transcript. Unknown kinds decode to `.other` so a newer server never breaks the app.
enum ChatMsg: Decodable, Identifiable, Hashable {
    case user(id: String, ts: String, text: String, command: String?)
    case assistant(id: String, ts: String, model: String, blocks: [Block])
    case result(id: String, toolUseId: String, text: String, isError: Bool)
    case note(id: String, text: String)
    case title(id: String, title: String)
    case mode(id: String, mode: String)
    case other(id: String)

    private enum K: String, CodingKey { case t, id, ts, text, command, model, blocks, toolUseId, isError, title, mode }
    init(from d: Decoder) throws {
        let c = try d.container(keyedBy: K.self)
        let id = (try? c.decode(String.self, forKey: .id)) ?? UUID().uuidString
        let ts = (try? c.decode(String.self, forKey: .ts)) ?? ""
        switch (try? c.decode(String.self, forKey: .t)) ?? "" {
        case "user": self = .user(id: id, ts: ts, text: (try? c.decode(String.self, forKey: .text)) ?? "", command: try? c.decode(String.self, forKey: .command))
        case "assistant": self = .assistant(id: id, ts: ts, model: (try? c.decode(String.self, forKey: .model)) ?? "", blocks: (try? c.decode([Block].self, forKey: .blocks)) ?? [])
        case "result": self = .result(id: id, toolUseId: (try? c.decode(String.self, forKey: .toolUseId)) ?? "", text: (try? c.decode(String.self, forKey: .text)) ?? "", isError: (try? c.decode(Bool.self, forKey: .isError)) ?? false)
        case "note": self = .note(id: id, text: (try? c.decode(String.self, forKey: .text)) ?? "")
        case "title": self = .title(id: id, title: (try? c.decode(String.self, forKey: .title)) ?? "")
        case "mode": self = .mode(id: id, mode: (try? c.decode(String.self, forKey: .mode)) ?? "")
        default: self = .other(id: id)
        }
    }
    var id: String {
        switch self {
        case .user(let id, _, _, _), .assistant(let id, _, _, _), .result(let id, _, _, _), .note(let id, _), .title(let id, _), .mode(let id, _), .other(let id): return id
        }
    }
}

struct LiveReply: Decodable {
    var dialogText: String?
    var running: Bool
    var screen: ScreenInfo?
    var msgs: [ChatMsg]
    var next: Int
    var start: Int?
    var title: String
    var transcript: Bool?
    var lastActivity: String?
    var queue: [String]?
}
struct HistoryReply: Decodable { var msgs: [ChatMsg]; var start: Int }
struct SendReply: Decodable { var ok: Bool; var queued: Bool? }
struct TermReply: Decodable { var running: Bool; var text: String?; var cols: Int?; var rows: Int? }
struct SlashCommand: Decodable, Identifiable, Hashable { var name: String; var description: String; var custom: Bool; var id: String { name } }
struct CommandsReply: Decodable { var commands: [SlashCommand] }
struct SessionReply: Decodable { var session: CodeSession; var project: CodeProject? }
struct SessionUsage: Decodable { var input: Int; var output: Int; var cacheRead: Int; var cacheWrite: Int; var cost: Double; var context: Int?; var model: String? }

struct FoldersReply: Decodable { var path: String; var parent: String?; var dirs: [Folder] }
struct Folder: Decodable, Identifiable, Hashable { var name: String; var rel: String; var id: String { rel } }

struct UsageTotals: Decodable, Hashable { var input: Int; var output: Int; var cacheRead: Int; var cacheWrite: Int; var messages: Int; var cost: Double
    var tokens: Int { input + output + cacheRead + cacheWrite } }
struct UsageDay: Decodable, Identifiable, Hashable { var day: String; var input: Int; var output: Int; var cacheRead: Int; var cacheWrite: Int; var cost: Double; var id: String { day } }
struct UsageGroup: Decodable, Identifiable, Hashable { var key: String; var cost: Double; var input: Int; var output: Int; var id: String { key } }
struct UsageSessionRow: Decodable, Identifiable, Hashable { var id: String; var title: String; var project: String; var tokens: Int; var cost: Double }
struct UsageOverview: Decodable {
    var days: [UsageDay]; var today: UsageTotals; var week: UsageTotals; var total: UsageTotals
    var byProject: [UsageGroup]; var byModel: [UsageGroup]; var sessions: [UsageSessionRow]
}
struct PlanSection: Decodable, Identifiable, Hashable { var label: String; var percent: Int; var resets: String; var id: String { label } }
struct PlanData: Decodable { var sections: [PlanSection]; var session: String? }
struct PlanUsage: Decodable { var data: PlanData?; var error: String?; var cached: Bool? }

struct TmuxSession: Decodable, Identifiable, Hashable { var name: String; var known: Bool; var sessionId: String?; var title: String?; var id: String { name } }
struct TmuxReply: Decodable { var sessions: [TmuxSession] }
struct ExternalSession: Decodable, Identifiable, Hashable {
    var key: String
    var cwd: String?
    var name: String?
    var session: String?
    var state: String?
    var id: String { key }
}
struct ExternalReply: Decodable { var sessions: [ExternalSession] }

// MARK: - Items, tickets, approvals
/// A task or a ticket (one record). Tasks have no workflow; tickets do. Everything past the basics is optional so an older server still decodes.
struct Item: Decodable, Identifiable, Hashable {
    var id: String
    var number: Int?
    var kind: String
    var title: String
    var detail: String?
    var state: String
    var pipelineId: String?
    var stageId: String?
    var stageLabel: String?
    var progress: Int?
    var dueAt: String?
    var priority: String?
    var assignee: String?
    var requester: String?
    var category: String?
    var tags: [String]?
    var fields: [String: JSONValue]?
    var createdAt: String?
    var closedAt: String?
    var nagCount: Int?
    var isTicket: Bool { kind == "ticket" }
    var open: Bool { state == "open" }
}
struct ItemsReply: Decodable { var items: [Item] }

struct Approval: Decodable, Identifiable, Hashable {
    var id: Int
    var kind: String
    var summary: String
    var reason: String?
    var status: String?
}
struct ApprovalsReply: Decodable { var approvals: [Approval] }
struct ResultReply: Decodable { var result: String? ; var reply: String?; var answer: String? }

struct ItemEvent: Decodable, Identifiable, Hashable {
    var at: String; var actor: String; var type: String; var data: JSONValue?
    var id: String { "\(at)|\(actor)|\(type)|\(data?.pretty ?? "")" }
}
struct FieldDef: Decodable, Identifiable, Hashable { var id: String; var label: String; var type: String; var options: [String]? }
struct Stage: Decodable, Identifiable, Hashable { var id: String; var label: String }
struct Workflow: Decodable, Identifiable, Hashable { var id: String; var name: String; var stages: [Stage]; var fields: [FieldDef]; var isDefault: Bool }
struct WorkflowsReply: Decodable { var pipelines: [Workflow]; var promote: String? }
struct LinkedItem: Decodable, Hashable { var id: String; var number: Int; var title: String; var state: String }
struct ItemLink: Decodable, Identifiable, Hashable { var kind: String; var direction: String; var item: LinkedItem; var id: String { "\(kind)|\(direction)|\(item.id)" } }
struct ItemFile: Decodable, Identifiable, Hashable { var id: Int; var name: String; var size: Int; var mime: String; var at: String }
struct ItemDetail: Decodable { var item: Item; var workflow: Workflow?; var events: [ItemEvent]; var links: [ItemLink]; var files: [ItemFile] }
