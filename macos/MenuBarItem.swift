import AppKit
import WebKit

final class MenuBarItem: NSObject {
    private let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
    private let onClick: () -> Void
    private var status: SessionStatus?
    private var observation: NSKeyValueObservation?

    init(webView: WKWebView, onClick: @escaping () -> Void) {
        self.onClick = onClick
        super.init()
        if let button = item.button {
            // Equal-width digits keep neighbouring icons from shifting every second.
            button.font = .monospacedDigitSystemFont(ofSize: NSFont.systemFontSize, weight: .regular)
            button.target = self
            button.action = #selector(clicked)
        }
        // The page changes its title once a second only while running, so no native timer is needed.
        observation = webView.observe(\.title, options: [.initial, .new]) { [weak self] webView, _ in
            self?.show(SessionStatus(pageTitle: webView.title ?? ""))
        }
    }

    private func show(_ next: SessionStatus) {
        guard next != status, let button = item.button else { return }
        if next.name != status?.name {
            button.image = NSImage(systemSymbolName: next.symbol, accessibilityDescription: next.name)
            button.imagePosition = next.text.isEmpty ? .imageOnly : .imageLeading
            button.toolTip = "One Sitting: \(next.name)"
        }
        button.title = next.text
        let spoken = next.text == next.name ? next.name : "\(next.name) \(next.text)"
        button.setAccessibilityLabel("One Sitting, \(spoken)")
        status = next
    }

    @objc private func clicked() { onClick() }
}
