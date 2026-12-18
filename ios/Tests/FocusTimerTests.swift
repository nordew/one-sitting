import Foundation
import Testing
@testable import OneSittingTimer

@MainActor
private final class TestAlerts: TimerAlerts {
    var pending: [UUID: Date] = [:]

    func schedule(id: UUID, deadline: Date, label: String) {
        pending[id] = deadline
    }

    func cancel(id: UUID) {
        pending.removeValue(forKey: id)
    }
}

@MainActor
struct FocusTimerTests {
    private let start = Date(timeIntervalSinceReferenceDate: 1000)
    private let name = "one-sitting-tests-\(UUID())"
    private let alerts = TestAlerts()

    @Test
    func runningAndPausedSessionsSurviveRelaunch() throws {
        let defaults = try #require(UserDefaults(suiteName: name))
        defer { defaults.removePersistentDomain(forName: name) }
        let timer = FocusTimer(defaults: defaults, alerts: alerts, now: start)
        timer.start(minutes: 25, label: " Review ", now: start)
        let originalAlert = try #require(alerts.pending.keys.first)

        let restored = FocusTimer(defaults: defaults, alerts: alerts, now: start.addingTimeInterval(10))
        #expect(restored.session?.label == "Review")
        #expect(alerts.pending == [originalAlert: start.addingTimeInterval(1500)])
        restored.pause(now: start.addingTimeInterval(20))
        #expect(alerts.pending.isEmpty)

        let paused = FocusTimer(defaults: defaults, alerts: alerts, now: start.addingTimeInterval(40))
        guard case .paused(let remaining) = paused.session?.clock else {
            Issue.record("Paused state did not survive relaunch.")
            return
        }
        #expect(remaining == 1480)
        paused.resume(now: start.addingTimeInterval(40))
        let resumedAlert = try #require(alerts.pending.keys.first)
        #expect(resumedAlert != originalAlert)
        #expect(alerts.pending == [resumedAlert: start.addingTimeInterval(1520)])
    }

    @Test
    func endingEarlyAndCancelingRemovePendingAlerts() throws {
        let defaults = try #require(UserDefaults(suiteName: name))
        defer { defaults.removePersistentDomain(forName: name) }
        let timer = FocusTimer(defaults: defaults, alerts: alerts, now: start)

        timer.start(minutes: 1, label: "", now: start)
        timer.finishEarly(now: start.addingTimeInterval(5))
        #expect(alerts.pending.isEmpty)
        #expect(timer.session == nil)
        #expect(timer.outcome == .finishedEarly)

        timer.start(minutes: 1, label: "", now: start)
        timer.cancel(now: start.addingTimeInterval(5))
        #expect(alerts.pending.isEmpty)
        #expect(timer.session == nil)
        #expect(timer.outcome == .canceled)
    }

    @Test
    func relaunchAfterDeadlineCompletesTheSession() throws {
        let defaults = try #require(UserDefaults(suiteName: name))
        defer { defaults.removePersistentDomain(forName: name) }
        let timer = FocusTimer(defaults: defaults, alerts: alerts, now: start)
        timer.start(minutes: 1, label: "", now: start)

        let restored = FocusTimer(defaults: defaults, alerts: alerts, now: start.addingTimeInterval(61))
        #expect(restored.session == nil)
        #expect(restored.outcome == .completed)
    }
}
