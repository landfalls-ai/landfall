import CoreGraphics
import Foundation
// Prints "x y w h" (points) of the largest on-screen window owned by the named app.
let owner = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "Claude"
let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as! [[String: Any]]
var best: ([String: Double], Double) = ([:], 0)
for w in list {
  guard (w[kCGWindowOwnerName as String] as? String) == owner,
        (w[kCGWindowLayer as String] as? Int) == 0,
        let b = w[kCGWindowBounds as String] as? [String: Double] else { continue }
  let a = (b["Width"] ?? 0) * (b["Height"] ?? 0)
  if a > best.1 { best = (b, a) }
}
let b = best.0
print(Int(b["X"] ?? 0), Int(b["Y"] ?? 0), Int(b["Width"] ?? 0), Int(b["Height"] ?? 0))
