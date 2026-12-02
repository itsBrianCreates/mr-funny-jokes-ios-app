import SwiftUI

// MARK: - Wide Layout Environment

enum AdaptiveLayout {
    /// Windows at least this wide get side-by-side layouts
    /// (iPhone Duo inner display, landscape Max, iPhone Mirroring).
    static let wideMinWidth: CGFloat = 700
}

private struct IsWideLayoutKey: EnvironmentKey {
    static let defaultValue = false
}

extension EnvironmentValues {
    /// True when the app window is wide enough for side-by-side layouts. Set once at the
    /// root so sheets, which can't measure the window they're presented over, adapt too.
    var isWideLayout: Bool {
        get { self[IsWideLayoutKey.self] }
        set { self[IsWideLayoutKey.self] = newValue }
    }
}

// MARK: - Scroll Edge

extension View {
    /// Content fades softly under the status bar as it scrolls, with no frosted
    /// bar and no line across it. iOS 26 and later; earlier versions keep their
    /// standard bar.
    @ViewBuilder
    func softTopScrollEdge() -> some View {
        if #available(iOS 26.0, *) {
            scrollEdgeEffectStyle(.soft, for: .top)
        } else {
            self
        }
    }
}
