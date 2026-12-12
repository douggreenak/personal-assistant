// Draws the 1024px app icon:  swiftc make-icon.swift -o mk && ./mk out.png   (needs macOS)
import CoreGraphics
import ImageIO
import UniformTypeIdentifiers
import Foundation
let s = 1024
let cs = CGColorSpaceCreateDeviceRGB()
let ctx = CGContext(data: nil, width: s, height: s, bitsPerComponent: 8, bytesPerRow: 0, space: cs, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
let grad = CGGradient(colorsSpace: cs, colors: [CGColor(red: 0.36, green: 0.30, blue: 0.95, alpha: 1), CGColor(red: 0.10, green: 0.62, blue: 0.95, alpha: 1)] as CFArray, locations: [0, 1])!
ctx.drawLinearGradient(grad, start: CGPoint(x: 0, y: CGFloat(s)), end: CGPoint(x: CGFloat(s), y: 0), options: [])
ctx.setStrokeColor(CGColor(red: 1, green: 1, blue: 1, alpha: 1)); ctx.setLineWidth(78); ctx.setLineCap(.round); ctx.setLineJoin(.round)
ctx.move(to: CGPoint(x: 310, y: 670)); ctx.addLine(to: CGPoint(x: 520, y: 512)); ctx.addLine(to: CGPoint(x: 310, y: 354)); ctx.strokePath()
ctx.move(to: CGPoint(x: 590, y: 354)); ctx.addLine(to: CGPoint(x: 740, y: 354)); ctx.strokePath()
let dest = CGImageDestinationCreateWithURL(URL(fileURLWithPath: CommandLine.arguments[1]) as CFURL, UTType.png.identifier as CFString, 1, nil)!
CGImageDestinationAddImage(dest, ctx.makeImage()!, nil); CGImageDestinationFinalize(dest)
