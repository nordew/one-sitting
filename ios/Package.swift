// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "OneSittingTimer",
    platforms: [.macOS(.v14)],
    targets: [
        .target(
            name: "OneSittingTimer",
            path: "OneSitting",
            exclude: ["OneSittingApp.swift", "TimerView.swift"]
        ),
        .testTarget(name: "OneSittingTimerTests", dependencies: ["OneSittingTimer"], path: "Tests"),
    ]
)
