import Foundation
import Observation

@MainActor
protocol TimerAlerts {
    func schedule(id: UUID, deadline: Date, label: String)
    func cancel(id: UUID)
}

@MainActor
@Observable
final class FocusTimer {
    struct Session: Codable {
        enum Clock: Codable {
            case running(deadline: Date, alertID: UUID)
            case paused(remaining: TimeInterval)
        }

        let minutes: Int
        let label: String
        var clock: Clock
    }

    enum Outcome: String {
        case completed = "Focus complete"
        case finishedEarly = "Finished early"
        case canceled = "Session canceled"
    }

    static let allowedMinutes = 1...999
    private static let storageKey = "focusSession"
    private let defaults: UserDefaults
    private let alerts: any TimerAlerts

    private(set) var session: Session? {
        didSet {
            if let session, let data = try? PropertyListEncoder().encode(session) {
                defaults.set(data, forKey: Self.storageKey)
            } else {
                defaults.removeObject(forKey: Self.storageKey)
            }
        }
    }
    private(set) var outcome: Outcome?

    init(defaults: UserDefaults, alerts: any TimerAlerts, now: Date = .now) {
        self.defaults = defaults
        self.alerts = alerts
        if let data = defaults.data(forKey: Self.storageKey) {
            session = try? PropertyListDecoder().decode(Session.self, from: data)
        }
        refresh(at: now)
        if let session, case let .running(deadline, alertID) = session.clock {
            alerts.schedule(id: alertID, deadline: deadline, label: session.label)
        }
    }

    func start(minutes: Int, label: String, now: Date = .now) {
        guard session == nil, Self.allowedMinutes.contains(minutes) else { return }
        outcome = nil
        let deadline = now.addingTimeInterval(TimeInterval(minutes * 60))
        let alertID = UUID()
        let label = label.trimmingCharacters(in: .whitespacesAndNewlines)
        session = Session(minutes: minutes, label: label, clock: .running(deadline: deadline, alertID: alertID))
        alerts.schedule(id: alertID, deadline: deadline, label: label)
    }

    func pause(now: Date = .now) {
        refresh(at: now)
        guard var session, case let .running(deadline, alertID) = session.clock else { return }
        session.clock = .paused(remaining: deadline.timeIntervalSince(now))
        self.session = session
        alerts.cancel(id: alertID)
    }

    func resume(now: Date = .now) {
        guard var session, case let .paused(remaining) = session.clock else { return }
        let deadline = now.addingTimeInterval(remaining)
        let alertID = UUID()
        session.clock = .running(deadline: deadline, alertID: alertID)
        self.session = session
        alerts.schedule(id: alertID, deadline: deadline, label: session.label)
    }

    func finishEarly(now: Date = .now) {
        end(with: .finishedEarly, at: now)
    }

    func cancel(now: Date = .now) {
        end(with: .canceled, at: now)
    }

    func refresh(at now: Date = .now) {
        guard case let .running(deadline, _) = session?.clock, deadline <= now else { return }
        session = nil
        outcome = .completed
    }

    private func end(with outcome: Outcome, at now: Date) {
        refresh(at: now)
        guard let session else { return }
        self.session = nil
        self.outcome = outcome
        if case let .running(_, alertID) = session.clock {
            alerts.cancel(id: alertID)
        }
    }
}
