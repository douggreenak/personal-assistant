import Foundation

struct APIError: LocalizedError {
    let message: String
    var status: Int = 0
    var errorDescription: String? { message }
}

/// Thin bearer-token client for the assistant's HTTP API.
struct API: Sendable {
    let base: URL
    let token: String

    private func request(_ method: String, _ path: String, query: [URLQueryItem] = [], body: Data? = nil, contentType: String? = "application/json", timeout: TimeInterval = 30) -> URLRequest {
        var c = URLComponents(url: base.appending(path: path), resolvingAgainstBaseURL: false)!
        if !query.isEmpty { c.queryItems = query }
        var r = URLRequest(url: c.url!, timeoutInterval: timeout)
        r.httpMethod = method
        r.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        if let body { r.httpBody = body; if let contentType { r.setValue(contentType, forHTTPHeaderField: "Content-Type") } }
        return r
    }

    /// Own session: a fresh pool of connections, so requests cancelled when you leave a screen can't leave a dead connection behind for the next one.
    private static let session: URLSession = {
        let c = URLSessionConfiguration.ephemeral
        c.waitsForConnectivity = false; c.httpMaximumConnectionsPerHost = 6; c.timeoutIntervalForResource = 120
        return URLSession(configuration: c)
    }()

    private func run(_ r: URLRequest) async throws -> Data {
        let data: Data, resp: URLResponse
        do { (data, resp) = try await Self.session.data(for: r) }
        catch let e as URLError {
            switch e.code {
            case .cancelled: throw CancellationError()
            case .notConnectedToInternet, .networkConnectionLost: throw APIError(message: "No connection to the server.")
            case .timedOut: throw APIError(message: "The server took too long to answer.")
            case .cannotConnectToHost, .cannotFindHost: throw APIError(message: "Can't reach the server. Is your VPN / Tailscale on?")
            default: throw APIError(message: e.localizedDescription)
            }
        }
        let status = (resp as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(status) else {
            let msg = (try? JSONDecoder().decode([String: String].self, from: data))?["error"]
            throw APIError(message: msg ?? (status == 401 ? "The token was refused." : "Server error (\(status))."), status: status)
        }
        return data
    }

    func get<T: Decodable>(_ path: String, _ query: [String: String] = [:], as: T.Type = T.self, timeout: TimeInterval = 30) async throws -> T {
        let q = query.sorted { $0.key < $1.key }.map { URLQueryItem(name: $0.key, value: $0.value) }
        let data = try await run(request("GET", path, query: q, timeout: timeout))
        do { return try JSONDecoder().decode(T.self, from: data) }
        catch { throw APIError(message: "Unexpected reply from the server (\(path)).") }
    }

    @discardableResult
    func post(_ path: String, _ body: [String: Any] = [:], method: String = "POST") async throws -> Data {
        let data = try JSONSerialization.data(withJSONObject: body)
        return try await run(request(method, path, body: data, timeout: 90))
    }

    func post<T: Decodable>(_ path: String, _ body: [String: Any] = [:], as: T.Type) async throws -> T {
        let data = try await post(path, body)
        do { return try JSONDecoder().decode(T.self, from: data) }
        catch { throw APIError(message: "Unexpected reply from the server (\(path)).") }
    }

    func delete(_ path: String) async throws { _ = try await run(request("DELETE", path)) }

    /// Uploads get their own session: a large file takes far longer than the two minutes other requests are allowed.
    private static let uploads: URLSession = {
        let c = URLSessionConfiguration.ephemeral
        c.waitsForConnectivity = false; c.timeoutIntervalForResource = 6 * 3600
        return URLSession(configuration: c)
    }()

    /// Streams the file from disk, so its size is not limited by the phone's memory.
    func upload(_ path: String, name: String, file: URL) async throws -> String {
        struct R: Decodable { let path: String }
        let r = request("POST", path, query: [URLQueryItem(name: "name", value: name)], contentType: nil, timeout: 300)
        var r2 = r; r2.setValue("application/octet-stream", forHTTPHeaderField: "Content-Type")
        let data: Data, resp: URLResponse
        do { (data, resp) = try await Self.uploads.upload(for: r2, fromFile: file) }
        catch { throw APIError(message: "The upload was interrupted: \(error.localizedDescription)") }
        let status = (resp as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(status) else {
            let said = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
            throw APIError(message: said?["error"] as? String ?? "The upload failed (\(status)).", status: status)
        }
        return try JSONDecoder().decode(R.self, from: data).path
    }

    func upload(_ path: String, name: String, data: Data) async throws -> String {
        struct R: Decodable { let path: String }
        let out = try await run(request("POST", path, query: [URLQueryItem(name: "name", value: name)], body: data, contentType: "application/octet-stream", timeout: 120))
        return try JSONDecoder().decode(R.self, from: out).path
    }

    /// Raw file body with its name in the query (item attachments); returns the server's reply.
    func attach(_ path: String, name: String, mime: String, data: Data) async throws -> Data {
        try await run(request("POST", path, query: [URLQueryItem(name: "name", value: name)], body: data, contentType: mime, timeout: 120))
    }

    func bytes(_ path: String, _ query: [String: String] = [:], timeout: TimeInterval = 60) async throws -> Data {
        try await run(request("GET", path, query: query.map { URLQueryItem(name: $0.key, value: $0.value) }, timeout: timeout))
    }

    /// Sends a body that isn't JSON made here (a key file, a backup).
    func postRaw(_ path: String, _ data: Data, contentType: String = "application/octet-stream") async throws -> Data {
        try await run(request("POST", path, body: data, contentType: contentType, timeout: 120))
    }
}
