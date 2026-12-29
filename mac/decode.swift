// Turns a camera frame (MP4) or an image from stdin into a BMP on stdout. Nothing is written to disk.
// Usage: decode <max side in pixels> < frame.mp4 > frame.bmp
import AVFoundation
import ImageIO

/// Serves the MP4 to AVFoundation from memory.
final class MemoryLoader: NSObject, AVAssetResourceLoaderDelegate {
    private let data: Data
    init(_ data: Data) { self.data = data }

    func resourceLoader(_ loader: AVAssetResourceLoader,
                        shouldWaitForLoadingOfRequestedResource request: AVAssetResourceLoadingRequest) -> Bool {
        if let info = request.contentInformationRequest {
            info.contentType = AVFileType.mp4.rawValue
            info.contentLength = Int64(data.count)
            info.isByteRangeAccessSupported = true
        }
        if let wanted = request.dataRequest {
            let start = min(Int(wanted.requestedOffset), data.count)
            let end = wanted.requestsAllDataToEndOfResource ? data.count : min(start + wanted.requestedLength, data.count)
            wanted.respond(with: data.subdata(in: start..<end))
        }
        request.finishLoading()
        return true
    }
}

func firstFrame(_ mp4: Data) async throws -> CGImage {
    let loader = MemoryLoader(mp4)
    defer { withExtendedLifetime(loader) {} } // the asset does not keep its delegate alive
    let asset = AVURLAsset(url: URL(string: "memory://frame.mp4")!)
    asset.resourceLoader.setDelegate(loader, queue: DispatchQueue(label: "loader"))
    let generator = AVAssetImageGenerator(asset: asset)
    generator.appliesPreferredTrackTransform = true
    generator.requestedTimeToleranceBefore = .positiveInfinity
    generator.requestedTimeToleranceAfter = .positiveInfinity
    return try await generator.image(at: .zero).image
}

/// Uncompressed 32-bit BMP, rows top-down, pixels in B, G, R, X order.
func bmp(_ image: CGImage, maxSide: Int) -> Data? {
    let scale = min(1, Double(maxSide) / Double(max(image.width, image.height)))
    let width = max(1, Int(Double(image.width) * scale)), height = max(1, Int(Double(image.height) * scale))
    guard let context = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4,
                                  space: CGColorSpace(name: CGColorSpace.sRGB)!,
                                  bitmapInfo: CGImageAlphaInfo.noneSkipFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue)
    else { return nil }
    context.interpolationQuality = .high
    context.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
    let size = width * height * 4
    var file = Data("BM".utf8)
    func append<T: FixedWidthInteger>(_ value: T) { withUnsafeBytes(of: value.littleEndian) { file.append(contentsOf: $0) } }
    append(UInt32(54 + size)); append(UInt32(0)); append(UInt32(54))
    append(UInt32(40)); append(Int32(width)); append(Int32(-height)); append(UInt16(1)); append(UInt16(32))
    append(UInt32(0)); append(UInt32(size)); append(Int32(2835)); append(Int32(2835)); append(UInt32(0)); append(UInt32(0))
    file.append(Data(bytes: context.data!, count: size))
    return file
}

func fail(_ message: String) -> Never {
    FileHandle.standardError.write(Data((message + "\n").utf8))
    exit(1)
}

guard CommandLine.arguments.count == 2, let maxSide = Int(CommandLine.arguments[1]), maxSide > 0 else {
    fail("Usage: decode <max side in pixels>")
}
let input = FileHandle.standardInput.readDataToEndOfFile()
do {
    let image: CGImage
    if let source = CGImageSourceCreateWithData(input as CFData, nil), let still = CGImageSourceCreateImageAtIndex(source, 0, nil) {
        image = still
    } else {
        image = try await firstFrame(input)
    }
    guard let output = bmp(image, maxSide: maxSide) else { fail("Not enough memory") }
    FileHandle.standardOutput.write(output)
} catch {
    fail(error.localizedDescription)
}
