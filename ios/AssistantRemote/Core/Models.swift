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
    var array: [JSONValue] { if case .array(let a) = self { return a }; return [] }
    /// Indented, for "Details" boxes where the nesting matters.
    func outline(_ depth: Int = 0) -> String {
        let pad = String(repeating: "  ", count: depth)
        switch self {
        case .object(let o): return o.sorted { $0.key < $1.key }.map { k, v in
            switch v { case .object, .array: return "\(pad)\(k):\n\(v.outline(depth + 1))"; default: return "\(pad)\(k): \(v.pretty)" } }.joined(separator: "\n")
        case .array(let a): return a.map { v in if case .object = v { return v.outline(depth) }; return "\(pad)- \(v.pretty)" }.joined(separator: "\n")
        default: return pad + pretty
        }
    }
    subscript(key: String) -> JSONValue? { if case .object(let o) = self { return o[key] }; return nil }
    var pretty: String {
        switch self {
        case .string(let s): return s
        case .number(let n): return n == n.rounded() && abs(n) < 1e15 ? String(Int(n)) : String(n)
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

/// Permission modes in plain words.
func modeLabel(_ m: String) -> String {
    switch m { case "": "Server default"; case "manual", "default": "Ask first"; case "acceptEdits": "Accept edits"; case "auto": "Auto"; case "plan": "Plan"; case "dontAsk": "Don't ask"; case "bypassPermissions": "Bypass permissions"; default: m }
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

struct PermissionOption: Decodable, Hashable { var key: String; var label: String; var selected: Bool; var description: String?; var checked: Bool?; var other: Bool? }
/// Extras for Claude's own questions: step tabs, tick-all-that-apply, a Next/Submit button, a row you can type into.
struct AskInfo: Decodable, Hashable {
    struct Tab: Decodable, Hashable { var label: String; var done: Bool }
    var tabs: [Tab]; var current: Int?; var multi: Bool; var submit: String?; var onSubmit: Bool; var typing: Bool; var more: Bool
}
struct PermissionPrompt: Decodable, Hashable { var question: String; var detail: String; var options: [PermissionOption]; var ask: AskInfo? }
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

/// The diff Claude Code recorded for an edit, with real line numbers.
struct Patch: Decodable, Hashable {
    struct Hunk: Decodable, Hashable { var oldStart: Int; var newStart: Int; var lines: [String] }
    var file: String?; var hunks: [Hunk]; var added: Int; var removed: Int
}
struct ToolResult: Decodable, Hashable {
    var toolUseId = "", text = "", isError = false
    var truncated: Int?, interrupted: Bool?, meta: String?, patch: Patch?
    private enum K: String, CodingKey { case toolUseId, text, isError, truncated, interrupted, meta, patch }
    init() {}
    init(from d: Decoder) throws {
        let c = try d.container(keyedBy: K.self)
        toolUseId = (try? c.decode(String.self, forKey: .toolUseId)) ?? ""; text = (try? c.decode(String.self, forKey: .text)) ?? ""
        isError = (try? c.decode(Bool.self, forKey: .isError)) ?? false; truncated = try? c.decode(Int.self, forKey: .truncated)
        interrupted = try? c.decode(Bool.self, forKey: .interrupted); meta = try? c.decode(String.self, forKey: .meta); patch = try? c.decode(Patch.self, forKey: .patch)
    }
}

/// One entry of the conversation, read from Claude Code's transcript. Unknown kinds decode to `.other` so a newer server never breaks the app.
enum ChatMsg: Decodable, Identifiable, Hashable {
    case user(id: String, ts: String, text: String, command: String?)
    case assistant(id: String, ts: String, model: String, blocks: [Block])
    case result(id: String, ToolResult)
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
        case "result": self = .result(id: id, (try? ToolResult(from: d)) ?? ToolResult())
        case "note": self = .note(id: id, text: (try? c.decode(String.self, forKey: .text)) ?? "")
        case "title": self = .title(id: id, title: (try? c.decode(String.self, forKey: .title)) ?? "")
        case "mode": self = .mode(id: id, mode: (try? c.decode(String.self, forKey: .mode)) ?? "")
        default: self = .other(id: id)
        }
    }
    var id: String {
        switch self {
        case .user(let id, _, _, _), .assistant(let id, _, _, _), .result(let id, _), .note(let id, _), .title(let id, _), .mode(let id, _), .other(let id): return id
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
struct SlashCommand: Decodable, Identifiable, Hashable { var name: String; var description: String; var custom: Bool; var id: String { name }
    /// The server sends names with their slash ("/clear").
    var bare: String { name.hasPrefix("/") ? String(name.dropFirst()) : name } }
struct CommandsReply: Decodable { var commands: [SlashCommand] }
struct SessionReply: Decodable { var session: CodeSession }   // the reply's project has no session list, so it is not a CodeProject
struct SessionUsage: Decodable { var input: Int; var output: Int; var cacheRead: Int; var cacheWrite: Int; var cost: Double; var context: Int?; var model: String?; var messages: Int?; var meta: SessionMeta?
    /// How full the context window is: 200k tokens, or a million for the 1M models.
    var contextPercent: Int? {
        guard let context else { return nil }
        let window = (model ?? "").lowercased().contains("1m") || context > 200_000 ? 1_000_000.0 : 200_000.0
        return min(100, Int((Double(context) / window * 100).rounded()))
    }
}
struct SessionMeta: Decodable { var branch: String?; var version: String?; var effort: String?; var cwd: String?; var startedAt: String?; var turns: Int?; var workSeconds: Int?; var compactions: Int?; var toolCalls: Int?; var tools: [String: Int]?; var filesChanged: [String]? }

struct FoldersReply: Decodable { var path: String; var parent: String?; var dirs: [Folder] }
struct Folder: Decodable, Identifiable, Hashable { var name: String; var rel: String; var id: String { rel } }

struct UsageTotals: Decodable, Hashable { var input: Int; var output: Int; var cacheRead: Int; var cacheWrite: Int; var messages: Int; var cost: Double
    var tokens: Int { input + output + cacheRead + cacheWrite } }
struct UsageDay: Decodable, Identifiable, Hashable { var day: String; var input: Int; var output: Int; var cacheRead: Int; var cacheWrite: Int; var cost: Double; var id: String { day } }
struct UsageGroup: Decodable, Identifiable, Hashable { var key: String; var cost: Double; var input: Int; var output: Int; var id: String { key } }
struct UsageSessionRow: Decodable, Identifiable, Hashable { var id: String; var title: String; var project: String; var tokens: Int; var cost: Double }
struct UsageOverview: Decodable {
    var days: [UsageDay]; var today: UsageTotals; var week: UsageTotals; var total: UsageTotals
    var byProject: [UsageGroup]; var byModel: [UsageGroup]; var byMachine: [UsageGroup]?; var sessions: [UsageSessionRow]
}
struct PlanSection: Decodable, Identifiable, Hashable { var label: String; var percent: Int; var resets: String; var id: String { label } }
struct PlanData: Decodable { var sections: [PlanSection]; var session: String? }
struct PlanUsage: Decodable { var data: PlanData?; var error: String?; var cached: Bool? }
struct UsagePicture: Decodable, Identifiable, Hashable { var id: String; var path: String; var name: String; var size: Int; var at: Double }
struct UsagePictures: Decodable { var pictures: [UsagePicture] }
struct ManualUsage: Decodable, Identifiable, Hashable { var id = 0; var day = ""; var model = "Sonnet"; var device = ""; var input = 0; var output = 0; var cacheRead = 0; var cacheWrite = 0 }
struct ManualUsageList: Decodable { var entries: [ManualUsage] }
struct Resources: Decodable {
    struct CPU: Decodable { var model: String; var threads: Int; var percent: Double; var perCore: [Double]; var load: [Double] }
    struct Memory: Decodable { var total: Double; var available: Double; var swapTotal: Double; var swapFree: Double }
    struct GPU: Decodable { var name: String; var busy: Double?; var memUsed: Double?; var memTotal: Double?; var temp: Double? }
    struct Temp: Decodable { var label: String; var c: Double }
    struct Disk: Decodable { var path: String; var total: Double; var free: Double }
    var cpu: CPU; var mem: Memory; var gpus: [GPU]; var temps: [Temp]; var disks: [Disk?]; var uptime: Double
}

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
    var snoozeUntil: String?
    var due: Date? { dueAt?.isoDate }
    var overdue: Bool { open && (due.map { $0 < Date() } ?? false) }
    var snoozed: Date? { snoozeUntil?.isoDate.flatMap { $0 > Date() ? $0 : nil } }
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
    var createdAt: String?
    var payload: JSONValue?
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

// MARK: - Status, inbox, search
struct ServerStatus: Decodable {
    struct Queue: Decodable { var pending: Int; var failing: Int; var total: Int }
    struct Counts: Decodable { var open: Int; var tickets: Int; var reminders: Int; var tasks: Int; var overdue: Int }
    struct Source: Decodable, Hashable { var source: String; var n: Int }
    var version: String; var uptimeSec: Double; var tz: String; var model: String
    var queue: Queue; var items: Counts; var approvals: Int; var indexedFiles: Int?; var bySource: [Source]
}
struct Integration: Decodable, Identifiable, Hashable { var id: String; var name: String; var configured: Bool; var ok: Bool?; var detail: String }
struct IntegrationsReply: Decodable { var integrations: [Integration] }
struct Activity: Decodable, Identifiable, Hashable { var id: Int; var at: String; var actor: String; var type: String; var itemId: String; var title: String }
struct ActivityReply: Decodable { var events: [Activity] }
struct LogLine: Decodable, Hashable { var at: String; var level: String; var text: String }
struct LogsReply: Decodable { var lines: [LogLine] }
struct ClaudeUsage: Decodable {
    struct Purpose: Decodable, Hashable { var purpose: String; var calls: Int; var tokens: Int }
    struct Budget: Decodable { var used: Int; var limit: Int; var open: Bool? }
    var calls: Int; var failed: Int; var input: Int; var output: Int; var cacheRead: Int; var filtered: Int; var byPurpose: [Purpose]; var budget: Budget?
}
struct InboxMessage: Decodable, Identifiable, Hashable {
    var id: Int; var source: String; var sender: String?; var subject: String?; var body: String
    var receivedAt: String?; var processedAt: String?; var attempts: Int?; var error: String?
    var failing: Bool { processedAt == nil && !(error ?? "").isEmpty }
}
struct MessagesReply: Decodable { var messages: [InboxMessage] }
struct SearchHit: Decodable, Hashable { var kind: String; var ref: String; var title: String; var snippet: String; var source: String? }
struct SearchReply: Decodable { var hits: [SearchHit] }

// MARK: - Settings, connectors, backups
struct ServerSetting: Decodable, Identifiable, Hashable {
    var key: String; var label: String; var group: String; var type: String; var help: String?; var placeholder: String?
    var connection: String?; var advanced: Bool?; var value: String; var isSet: Bool; var overridden: Bool
    var id: String { key }
}
struct SettingsReply: Decodable { var settings: [ServerSetting] }
struct SetupGuide: Decodable, Identifiable, Hashable {
    struct Field: Decodable, Hashable { var label: String; var hint: String; var optional: Bool? }
    struct Link: Decodable, Hashable { var label: String; var url: String }
    var id: String; var name: String; var summary: String; var steps: [String]; var fields: [Field]; var note: String?; var links: [Link]?
}
struct GuidesReply: Decodable { var guides: [SetupGuide] }
struct SetupResult: Decodable { var saved: [String]; var missing: [String]; var ignored: [String]; var restart: Bool }
struct Connector: Decodable, Identifiable, Hashable {
    struct Auth: Decodable, Hashable { var type: String }
    struct Poll: Decodable, Hashable { var path: String; var intervalMinutes: Double }
    struct MCP: Decodable, Hashable { var url: String }
    struct Action: Decodable, Identifiable, Hashable { var id: String; var name: String; var description: String; var method: String; var path: String; var readOnly: Bool? }
    struct Manifest: Decodable, Hashable { var name: String; var description: String; var baseUrl: String; var auth: Auth; var poll: Poll?; var actions: [Action]?; var mcp: MCP?; var instructions: String?; var actOnReceived: Bool? }
    var id: String; var manifest: Manifest; var status: String; var lastRunAt: String?; var lastError: String?
    var secretName: String?; var secretSet: Bool?; var tested: Bool; var autoActions: [String]
}
struct ConnectorsReply: Decodable { var connectors: [Connector] }
struct AutoJob: Decodable { var id: String; var state: String; var steps: [String]; var secret: String?; var result: String? }
struct AutoJobReply: Decodable { var job: AutoJob }
struct BackupFile: Decodable, Identifiable, Hashable { var name: String; var kind: String; var size: Int; var at: String; var id: String { name } }
struct BackupsReply: Decodable {
    struct Last: Decodable { var ok: Bool; var at: String?; var error: String? }
    var auto: Bool; var hour: Int; var keep: Int; var last: Last?; var backups: [BackupFile]
}
