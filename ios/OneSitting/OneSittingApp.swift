import OSLog
import SwiftUI
import UserNotifications

@main
struct OneSittingApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate
    @State private var timer = FocusTimer(defaults: .standard, alerts: CompletionAlerts())

    var body: some Scene {
        WindowGroup {
            TimerView(timer: timer)
                .tint(.teal)
        }
    }
}

final class AppDelegate: NSObject, UIApplicationDelegate, UNUserNotificationCenterDelegate {
    func application(
        _ application: UIApplication,
        didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]? = nil
    ) -> Bool {
        UNUserNotificationCenter.current().delegate = self
        return true
    }

    nonisolated func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        willPresent notification: UNNotification
    ) async -> UNNotificationPresentationOptions {
        [.banner, .sound]
    }
}

@MainActor
private final class CompletionAlerts: TimerAlerts {
    private let center = UNUserNotificationCenter.current()
    private let logger = Logger(subsystem: "com.nordew.onesitting", category: "completion-alerts")
    private var scheduling: (id: UUID, task: Task<Void, Never>)?

    func schedule(id: UUID, deadline: Date, label: String) {
        scheduling?.task.cancel()
        scheduling = (id, Task {
            do {
                let authorized = try await center.requestAuthorization(options: [.alert, .sound])
                guard authorized, !Task.isCancelled else { return }
                let remaining = deadline.timeIntervalSinceNow
                guard remaining > 0 else { return }

                let content = UNMutableNotificationContent()
                content.title = "Focus complete"
                content.body = label.isEmpty ? "Your focus timer ended." : label
                content.sound = .default
                let trigger = UNTimeIntervalNotificationTrigger(timeInterval: remaining, repeats: false)
                let request = UNNotificationRequest(identifier: id.uuidString, content: content, trigger: trigger)

                // A pause or cancel can land while iOS is registering the request.
                defer {
                    if Task.isCancelled {
                        removeAlert(id)
                    }
                }
                try await center.add(request)
            } catch {
                logger.error("Completion alert failed: \(error.localizedDescription, privacy: .public)")
            }
        })
    }

    func cancel(id: UUID) {
        if scheduling?.id == id {
            scheduling?.task.cancel()
            scheduling = nil
        }
        removeAlert(id)
    }

    private func removeAlert(_ id: UUID) {
        let identifiers = [id.uuidString]
        center.removePendingNotificationRequests(withIdentifiers: identifiers)
        center.removeDeliveredNotifications(withIdentifiers: identifiers)
    }
}
