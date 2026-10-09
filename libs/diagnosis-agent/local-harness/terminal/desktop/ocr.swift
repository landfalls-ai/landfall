import AppKit
import Foundation
import Vision

// Prints the text lines Vision recognizes in an image file, one per line, top
// to bottom. Usage: ocr [--boxes] <image path>. Exits 2 when the image cannot be
// read. With --boxes, the first line is `#size <width> <height>` (pixels) and each
// line after it is `<x>\t<y>\t<w>\t<h>\t<text>` in pixels, origin top left.
var args = Array(CommandLine.arguments.dropFirst())
let boxes = args.first == "--boxes"
if boxes { args.removeFirst() }
guard let path = args.first else {
  FileHandle.standardError.write(Data("usage: ocr [--boxes] <image path>\n".utf8))
  exit(64)
}
guard let image = NSImage(contentsOfFile: path),
      let cg = image.cgImage(forProposedRect: nil, context: nil, hints: nil) else {
  FileHandle.standardError.write(Data("cannot read an image at \(path)\n".utf8))
  exit(2)
}
let request = VNRecognizeTextRequest()
request.recognitionLevel = .accurate
request.usesLanguageCorrection = false
request.recognitionLanguages = ["en-US"]
let handler = VNImageRequestHandler(cgImage: cg, options: [:])
do {
  try handler.perform([request])
} catch {
  FileHandle.standardError.write(Data("vision failed: \(error)\n".utf8))
  exit(3)
}
let observations = (request.results ?? []).sorted { $0.boundingBox.minY > $1.boundingBox.minY }
let W = Double(cg.width), H = Double(cg.height)
if boxes { print("#size \(cg.width) \(cg.height)") }
for o in observations {
  guard let top = o.topCandidates(1).first else { continue }
  if boxes {
    let b = o.boundingBox
    let x = Int(b.minX * W), y = Int((1 - b.maxY) * H), w = Int(b.width * W), h = Int(b.height * H)
    print("\(x)\t\(y)\t\(w)\t\(h)\t\(top.string)")
  } else {
    print(top.string)
  }
}
