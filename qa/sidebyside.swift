// swift qa/sidebyside.swift out.png ref.png mine.png : reference left, build right, both scaled to the same height
import AppKit
let a = NSImage(contentsOfFile: CommandLine.arguments[2])!, b = NSImage(contentsOfFile: CommandLine.arguments[3])!
let h: CGFloat = 1704
func w(_ i: NSImage) -> CGFloat { i.size.width * h / i.size.height }
let W = Int(w(a) + w(b) + 60), H = Int(h) + 40
let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: W, pixelsHigh: H, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
NSGraphicsContext.saveGraphicsState(); NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
NSColor.gray.setFill(); NSRect(x: 0, y: 0, width: W, height: H).fill()
a.draw(in: NSRect(x: 20, y: 20, width: w(a), height: h)); b.draw(in: NSRect(x: 40 + w(a), y: 20, width: w(b), height: h))
NSGraphicsContext.restoreGraphicsState()
try! rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: CommandLine.arguments[1]))
