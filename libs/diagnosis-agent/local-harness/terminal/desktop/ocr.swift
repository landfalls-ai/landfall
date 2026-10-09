import AppKit
import Foundation
import Vision

// Prints the text lines Vision recognizes in an image file, one per line, top
// to bottom. Usage: ocr <image path>. Exits 2 when the image cannot be read.
guard CommandLine.arguments.count > 1 else {
  FileHandle.standardError.write(Data("usage: ocr <image path>\n".utf8))
  exit(64)
}
let path = CommandLine.arguments[1]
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
for o in observations {
  if let top = o.topCandidates(1).first { print(top.string) }
}
