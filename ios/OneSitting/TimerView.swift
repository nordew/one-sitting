import SwiftUI

struct TimerView: View {
    private enum Field: Hashable {
        case minutes
        case label
    }

    let timer: FocusTimer
    @Environment(\.scenePhase) private var scenePhase
    @FocusState private var focused: Field?
    @State private var minutes: String
    @State private var label: String

    init(timer: FocusTimer) {
        self.timer = timer
        _minutes = State(initialValue: String(timer.session?.minutes ?? 25))
        _label = State(initialValue: timer.session?.label ?? "")
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 24) {
                Text("One Sitting")
                    .font(.title.bold())

                if let session = timer.session {
                    sessionView(session)
                } else {
                    setupView
                }
            }
            .frame(maxWidth: 420)
            .padding(24)
            .frame(maxWidth: .infinity)
        }
        .scrollDismissesKeyboard(.interactively)
        .onChange(of: scenePhase) {
            if scenePhase == .active {
                timer.refresh()
            }
        }
    }

    private var setupView: some View {
        VStack(alignment: .leading, spacing: 16) {
            if let outcome = timer.outcome {
                Text(outcome.rawValue)
                    .font(.headline)
                    .foregroundStyle(.secondary)
            }

            VStack(alignment: .leading, spacing: 6) {
                Text("Minutes")
                    .font(.subheadline)
                TextField("1-999", text: $minutes)
                    .keyboardType(.numberPad)
                    .textFieldStyle(.roundedBorder)
                    .accessibilityLabel("Minutes")
                    .focused($focused, equals: .minutes)
                if !minutes.isEmpty && validMinutes == nil {
                    Text("Enter 1 to 999 minutes.")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
            }

            TextField("Label (optional)", text: $label)
                .textFieldStyle(.roundedBorder)
                .submitLabel(.done)
                .focused($focused, equals: .label)
                .onSubmit { focused = nil }

            Button {
                guard let validMinutes else { return }
                focused = nil
                timer.start(minutes: validMinutes, label: label)
            } label: {
                Text("Start")
                    .frame(maxWidth: .infinity)
            }
            .buttonStyle(.borderedProminent)
            .controlSize(.large)
            .disabled(validMinutes == nil)
        }
    }

    private var validMinutes: Int? {
        guard let value = Int(minutes.trimmingCharacters(in: .whitespacesAndNewlines)),
              FocusTimer.allowedMinutes.contains(value) else { return nil }
        return value
    }

    private func sessionView(_ session: FocusTimer.Session) -> some View {
        VStack(alignment: .leading, spacing: 16) {
            if !session.label.isEmpty {
                Text(session.label)
                    .font(.headline)
            }

            switch session.clock {
            case let .running(deadline, _):
                TimelineView(.periodic(from: .now, by: 1)) { context in
                    countdown(deadline.timeIntervalSince(context.date))
                        .onChange(of: context.date, initial: true) {
                            timer.refresh(at: context.date)
                        }
                }
                primaryAction("Pause") { timer.pause() }
            case let .paused(remaining):
                Text("Paused")
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
                countdown(remaining)
                primaryAction("Resume") { timer.resume() }
            }

            Button("Finish early") { timer.finishEarly() }
                .buttonStyle(.bordered)
                .controlSize(.large)
            Button("Cancel timer", role: .destructive) { timer.cancel() }
                .buttonStyle(.borderless)
                .controlSize(.large)
        }
    }

    private func countdown(_ remaining: TimeInterval) -> some View {
        let seconds = max(0, Int(remaining.rounded(.up)))
        let duration = Duration.seconds(seconds)
        return Text(duration.formatted(.time(pattern: seconds >= 3600 ? .hourMinuteSecond : .minuteSecond)))
            .font(.system(size: 72, weight: .light, design: .rounded).monospacedDigit())
            .lineLimit(1)
            .minimumScaleFactor(0.5)
            .accessibilityLabel("Time remaining")
            .accessibilityValue(duration.formatted(.units(allowed: [.hours, .minutes, .seconds], width: .wide)))
    }

    private func primaryAction(_ title: LocalizedStringKey, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title)
                .frame(maxWidth: .infinity)
        }
        .buttonStyle(.borderedProminent)
        .controlSize(.large)
    }
}
