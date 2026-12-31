// The page title is the only channel from the web app, so its formats in renderTime() of app.js are a contract.
enum SessionStatus: Equatable {
    case idle
    case running(String)
    case paused(String)
    case done

    init(pageTitle: String) {
        let words = pageTitle.split(separator: " ").map(String.init)
        if words.first == "Done." {
            self = .done
        } else if words.count == 2, words[0] == "Paused", Self.isClock(words[1]) {
            self = .paused(words[1])
        } else if let clock = words.first, Self.isClock(clock) {
            self = .running(clock)
        } else {
            self = .idle
        }
    }

    private static func isClock(_ text: String) -> Bool {
        let parts = text.split(separator: ":", omittingEmptySubsequences: false)
        return parts.count == 2 && parts.allSatisfy { !$0.isEmpty && $0.allSatisfy(\.isNumber) }
    }

    var text: String {
        switch self {
        case .idle: return ""
        case .running(let clock), .paused(let clock): return clock
        case .done: return "Done"
        }
    }

    var symbol: String {
        switch self {
        case .idle, .running: return "timer"
        case .paused: return "pause.fill"
        case .done: return "checkmark"
        }
    }

    var name: String {
        switch self {
        case .idle: return "Ready"
        case .running: return "Focusing"
        case .paused: return "Paused"
        case .done: return "Done"
        }
    }
}
