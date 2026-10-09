// check.swift: read every rendered PNG back with macOS Vision OCR and fail on anything the ads must not show.
//
//   swift check.swift ../*.png
//
// It catches what a reader could see in the pixels, including inside the product stills: a handle, a
// production or -dev host, a join link, an email address, a price, old feature names, and the words the
// plan rules out. It prints every line it read, so a person can skim the whole image's text too.
import AppKit
import Foundation
import Vision

let banned: [(String, String)] = [
  ("jhonny", "a personal handle"), ("pickjonathan", "a personal handle"), ("pickjona", "a personal handle"),
  ("api-dev", "a -dev host"), ("dev.landfalls", "a -dev host"), ("app.landfalls", "a production host"),
  ("/j/", "a join link"), ("@landfalls", "an email address"), ("gmail", "an email address"),
  ("\u{2014}", "an em dash"), ("\u{2013}", "an en dash"), ("usage credits", "the credit tip"),
  ("price", "price language"), ("pricing", "price language"), ("free", "plan language"), ("trial", "plan language"),
  ("upgrade", "plan language"), ("discount", "price language"), ("subscription", "plan language"), ("per seat", "plan language"),
  ("replaces", "a ruled-out word"), ("grandbo", "an old feature name"), ("context lake", "an old feature name"),
  ("org memory", "an old feature name"), ("main context", "old vocabulary"), ("cursor", "a harness the plan does not name"),
]

func lines(of path: String) throws -> [String] {
  guard let image = NSImage(contentsOfFile: path),
        let cg = image.cgImage(forProposedRect: nil, context: nil, hints: nil) else {
    throw NSError(domain: "check", code: 1, userInfo: [NSLocalizedDescriptionKey: "cannot read \(path)"])
  }
  let request = VNRecognizeTextRequest()
  request.recognitionLevel = .accurate
  request.usesLanguageCorrection = false
  request.minimumTextHeight = 0.006
  try VNImageRequestHandler(cgImage: cg, options: [:]).perform([request])
  return (request.results ?? []).compactMap { $0.topCandidates(1).first?.string }
}

var failed = false
for path in CommandLine.arguments.dropFirst() {
  do {
    let read = try lines(of: path)
    var hits: [String] = []
    for line in read {
      let low = line.lowercased()
      // A run of nothing but dash-like marks is a drawn rule or a dashed border (the "Never checked" box),
      // not text; render.mjs separately proves no em or en dash character is in the page's text.
      if line.range(of: #"^[\s\-_\x{2010}-\x{2015}]+$"#, options: .regularExpression) != nil { continue }
      for (needle, why) in banned where low.contains(needle) {
        // landfalls.ai alone is the advertised address; only hosts under it are banned.
        hits.append("\"\(line)\" (\(why))")
      }
      // A money amount ("$10"), not a shell prompt ("$ grep").
      if line.range(of: #"[$€£₪]\s?[0-9]"#, options: .regularExpression) != nil {
        hits.append("\"\(line)\" (a price or a credit tip)")
      }
    }
    print("== \((path as NSString).lastPathComponent): \(read.count) lines read, \(hits.count) problem(s)")
    for line in read { print("   | \(line)") }
    for h in hits { print("   !! \(h)") }
    if !hits.isEmpty { failed = true }
  } catch {
    print("== \(path): \(error.localizedDescription)")
    failed = true
  }
}
exit(failed ? 1 : 0)
