import CoreGraphics
import Foundation

// Prints the window id of the largest layer-0 window owned by the named app
// (default "Claude"), or 0 when it has none. Used to capture that one window
// and nothing else on the screen.
let owner = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "Claude"
let list = (CGWindowListCopyWindowInfo([.optionAll], kCGNullWindowID) as? [[String: Any]]) ?? []
var best: (id: Int, area: Double) = (0, 0)
for w in list {
  guard (w[kCGWindowOwnerName as String] as? String) == owner,
        (w[kCGWindowLayer as String] as? Int) == 0,
        let b = w[kCGWindowBounds as String] as? [String: Double] else { continue }
  let area = (b["Width"] ?? 0) * (b["Height"] ?? 0)
  if area > best.area { best = (w[kCGWindowNumber as String] as? Int ?? 0, area) }
}
print(best.id)
