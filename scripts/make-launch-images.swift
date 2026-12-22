// Draws the launch screen's title and background, in light and dark, into the app's
// asset catalog. LaunchScreen.storyboard and SplashScreenView both show these same
// images in the same place, so nothing changes on screen when the app takes over from
// the launch screen. (A storyboard label can't use the rounded system font, and a
// launch screen can't draw a gradient.)
//
//   swift scripts/make-launch-images.swift
//
// Run it again after changing the title, its size or the yellow here.

import AppKit

let title = "Mr. Funny Jokes"
let titleSize: CGFloat = 42
let yellow: [CGFloat] = [1.0, 0.882, 0.208]  // Color.brandYellow
/// How much yellow is over the plain background at the very top
let strength: CGFloat = 0.3

let catalog = URL(fileURLWithPath: #filePath)
    .deletingLastPathComponent()
    .appendingPathComponent("../MrFunnyJokes/MrFunnyJokes/Assets.xcassets/Launch")
    .standardizedFileURL
let sRGB = CGColorSpace(name: CGColorSpace.sRGB)!

func context(width: Int, height: Int) -> CGContext {
    CGContext(
        data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0,
        space: sRGB, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    )!
}

func write(_ context: CGContext, to url: URL) throws {
    let bitmap = NSBitmapImageRep(cgImage: context.makeImage()!)
    try bitmap.representation(using: .png, properties: [:])!.write(to: url)
}

/// `images` is nil for a plain folder
func writeContents(_ images: [[String: Any]]?, to folder: URL) throws {
    var contents: [String: Any] = ["info": ["author": "xcode", "version": 1]]
    contents["images"] = images
    let data = try JSONSerialization.data(withJSONObject: contents, options: [.prettyPrinted, .sortedKeys])
    try data.write(to: folder.appendingPathComponent("Contents.json"))
}

func entry(_ filename: String, isDark: Bool, scale: Int? = nil) -> [String: Any] {
    var entry: [String: Any] = ["idiom": "universal", "filename": filename]
    if isDark { entry["appearances"] = [["appearance": "luminosity", "value": "dark"]] }
    if let scale { entry["scale"] = "\(scale)x" }
    return entry
}

func makeTitle(in folder: URL) throws {
    let system = NSFont.systemFont(ofSize: titleSize, weight: .bold)
    let font = NSFont(descriptor: system.fontDescriptor.withDesign(.rounded)!, size: titleSize)!
    var images: [[String: Any]] = []
    for isDark in [false, true] {
        let text = NSAttributedString(string: title, attributes: [
            .font: font, .foregroundColor: isDark ? NSColor.white : NSColor.black
        ])
        let line = CTLineCreateWithAttributedString(text)
        var ascent: CGFloat = 0, descent: CGFloat = 0
        let lineWidth = CTLineGetTypographicBounds(line, &ascent, &descent, nil)
        // Even sizes, so centering on a screen of even points lands on a whole point
        let width = (lineWidth / 2).rounded(.up) * 2
        let height = ((ascent + descent) / 2).rounded(.up) * 2
        for scale in [2, 3] {
            let context = context(width: Int(width) * scale, height: Int(height) * scale)
            context.scaleBy(x: CGFloat(scale), y: CGFloat(scale))
            context.textPosition = CGPoint(x: (width - lineWidth) / 2, y: descent)
            CTLineDraw(line, context)
            let filename = "title-\(isDark ? "dark" : "light")@\(scale)x.png"
            try write(context, to: folder.appendingPathComponent(filename))
            images.append(entry(filename, isDark: isDark, scale: scale))
        }
    }
    try writeContents(images, to: folder)
}

/// Yellow at the top, fading to the system background. A narrow strip: both screens
/// stretch it over the whole window.
func makeBackground(in folder: URL) throws {
    var images: [[String: Any]] = []
    for isDark in [false, true] {
        let base: CGFloat = isDark ? 0 : 1
        let height = 1000
        let context = context(width: 8, height: height)
        for y in 0..<height {
            let fromTop = 1 - (CGFloat(y) + 0.5) / CGFloat(height)
            let amount = strength * pow(1 - fromTop, 1.5)
            let color = yellow.map { base + ($0 - base) * amount } + [1]
            context.setFillColor(CGColor(colorSpace: sRGB, components: color)!)
            context.fill(CGRect(x: 0, y: y, width: 8, height: 1))
        }
        let filename = "background-\(isDark ? "dark" : "light").png"
        try write(context, to: folder.appendingPathComponent(filename))
        images.append(entry(filename, isDark: isDark))
    }
    try writeContents(images, to: folder)
}

let titleFolder = catalog.appendingPathComponent("LaunchTitle.imageset")
let backgroundFolder = catalog.appendingPathComponent("LaunchBackground.imageset")
for folder in [titleFolder, backgroundFolder] {
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
}
try writeContents(nil, to: catalog)
try makeTitle(in: titleFolder)
try makeBackground(in: backgroundFolder)
print("Wrote \(catalog.path)")
