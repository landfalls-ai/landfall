import AppKit
import CoreGraphics
import Foundation

// click.swift x y [count] : left-click at a screen point (points, not pixels),
// `count` times (default 1) 0.5 s apart, and only when the Claude app is the
// frontmost application AND the point lies inside Claude's largest window.
// Anything else exits 4 without clicking, so a stray click never lands on
// another app.
let owner = "Claude"
let a = CommandLine.arguments
guard a.count >= 3, let x = Double(a[1]), let y = Double(a[2]) else {
  FileHandle.standardError.write(Data("usage: click x y [count]\n".utf8))
  exit(64)
}
let count = a.count > 3 ? Int(a[3]) ?? 1 : 1

func claudeBounds() -> CGRect? {
  let list = (CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as? [[String: Any]]) ?? []
  var best: CGRect?
  for w in list {
    guard (w[kCGWindowOwnerName as String] as? String) == owner,
          (w[kCGWindowLayer as String] as? Int) == 0,
          let b = w[kCGWindowBounds as String] as? [String: Double] else { continue }
    let r = CGRect(x: b["X"] ?? 0, y: b["Y"] ?? 0, width: b["Width"] ?? 0, height: b["Height"] ?? 0)
    if best == nil || r.width * r.height > best!.width * best!.height { best = r }
  }
  return best
}

let p = CGPoint(x: x, y: y)
for i in 0..<count {
  let front = NSWorkspace.shared.frontmostApplication?.localizedName ?? "?"
  guard front == owner else {
    FileHandle.standardError.write(Data("ABORT: frontmost is \(front), nothing clicked\n".utf8))
    exit(4)
  }
  guard let b = claudeBounds(), b.contains(p) else {
    FileHandle.standardError.write(Data("ABORT: \(x),\(y) is outside the Claude window, nothing clicked\n".utf8))
    exit(4)
  }
  for t in [CGEventType.leftMouseDown, .leftMouseUp] {
    CGEvent(mouseEventSource: nil, mouseType: t, mouseCursorPosition: p, mouseButton: .left)?.post(tap: .cghidEventTap)
    usleep(60000)
  }
  if i < count - 1 { usleep(500000) }
}
