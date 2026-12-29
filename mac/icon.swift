// Draws the icons, a P in the style of Xiaomi Home: swift icon.swift <app.png> <menu-bar.png>
import AppKit

/// Draws on a transparent square and saves it as PNG.
func save(side: Int, to file: String, draw: () -> Void) throws {
    let bitmap = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: side, pixelsHigh: side, bitsPerSample: 8,
                                  samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
                                  colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: bitmap)
    draw()
    try bitmap.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: file))
}

/// The letter on a 1024 × 1024 canvas.
func drawLetter(_ color: NSColor) {
    let context = NSGraphicsContext.current!.cgContext
    context.beginTransparencyLayer(auxiliaryInfo: nil)

    // One thick line from the foot up, along the top and round the bowl.
    let letter = NSBezierPath()
    letter.move(to: NSPoint(x: 367, y: 277))
    letter.line(to: NSPoint(x: 367, y: 707))
    letter.line(to: NSPoint(x: 550, y: 707))
    letter.appendArc(withCenter: NSPoint(x: 550, y: 577), radius: 130, startAngle: 90, endAngle: -90, clockwise: true)
    letter.line(to: NSPoint(x: 367, y: 447))
    letter.lineWidth = 80
    letter.lineJoinStyle = .miter
    color.setStroke()
    letter.stroke()

    // Parallel slanted cuts through the stem and the bowl divide it into two parts.
    let cuts = NSBezierPath()
    for middle in [NSPoint(x: 367, y: 540), NSPoint(x: 680, y: 606)] {
        cuts.move(to: NSPoint(x: middle.x - 60, y: middle.y - 24))
        cuts.line(to: NSPoint(x: middle.x + 60, y: middle.y + 24))
    }
    cuts.lineWidth = 50
    context.setBlendMode(.clear)
    cuts.stroke()
    context.endTransparencyLayer()
}

try save(side: 1024, to: CommandLine.arguments[1]) {
    let square = NSBezierPath(roundedRect: NSRect(x: 100, y: 100, width: 824, height: 824), xRadius: 215, yRadius: 215)
    NSColor(deviceRed: 0x5E / 255, green: 0xC5 / 255, blue: 0x8C / 255, alpha: 1).setFill()
    square.fill()

    // A light rim inside the edge.
    NSGraphicsContext.saveGraphicsState()
    square.addClip()
    NSColor(deviceRed: 0.55, green: 0.95, blue: 0.76, alpha: 0.5).setStroke()
    square.lineWidth = 12
    square.stroke()
    NSGraphicsContext.restoreGraphicsState()

    drawLetter(.white)
}

// Only the shape matters here: macOS colours it to match the menu bar.
try save(side: 36, to: CommandLine.arguments[2]) {
    let visible = 564.0 // the part of the canvas around the letter
    let context = NSGraphicsContext.current!.cgContext
    context.scaleBy(x: 36 / visible, y: 36 / visible)
    context.translateBy(x: visible / 2 - 523.5, y: visible / 2 - 512)
    drawLetter(.black)
}
