import ExpoModulesCore
import ImageIO
import UIKit
import Vision

/// Text recognition takes a second or more. It gets its own queue so it does not hold up
/// the queue that every other Expo module shares for its background work.
private let rosterOcrQueue = DispatchQueue(label: "expo.modules.rosterocr.RecognitionQueue", qos: .userInitiated)

/**
 Reads the text in a photo with Apple's Vision framework.
 Everything happens on the device; the photo is never uploaded.
 */
public class RosterOcrModule: Module {
  public func definition() -> ModuleDefinition {
    Name("RosterOcr")

    // Returns { width, height, lines: [{ text, x, y, width, height }] }.
    // Positions are in pixels of the upright image, measured from its top-left corner.
    AsyncFunction("recognizeText") { (url: URL) -> [String: Any] in
      guard url.isFileURL else {
        throw RosterOcrInvalidImageException()
      }
      guard let image = UIImage(contentsOfFile: url.path), let cgImage = image.cgImage else {
        throw RosterOcrImageLoadException()
      }

      let request = VNRecognizeTextRequest()
      request.recognitionLevel = .accurate
      request.usesLanguageCorrection = true

      let handler = VNImageRequestHandler(
        cgImage: cgImage,
        orientation: rosterOcrOrientation(image.imageOrientation),
        options: [:]
      )
      do {
        try handler.perform([request])
      } catch {
        throw RosterOcrRecognitionFailedException(error.localizedDescription)
      }

      // UIImage.size already accounts for the image's orientation.
      let width = Double(image.size.width * image.scale)
      let height = Double(image.size.height * image.scale)
      var lines: [[String: Any]] = []

      for observation in request.results ?? [] {
        guard let candidate = observation.topCandidates(1).first else {
          continue
        }
        // Vision reports boxes as fractions of the image, measured from the bottom-left corner.
        let box = observation.boundingBox
        lines.append([
          "text": candidate.string,
          "x": Double(box.minX) * width,
          "y": (1.0 - Double(box.maxY)) * height,
          "width": Double(box.width) * width,
          "height": Double(box.height) * height
        ])
      }

      return [
        "width": width,
        "height": height,
        "lines": lines
      ]
    }.runOnQueue(rosterOcrQueue)
  }
}

private func rosterOcrOrientation(_ orientation: UIImage.Orientation) -> CGImagePropertyOrientation {
  switch orientation {
  case .up: return .up
  case .down: return .down
  case .left: return .left
  case .right: return .right
  case .upMirrored: return .upMirrored
  case .downMirrored: return .downMirrored
  case .leftMirrored: return .leftMirrored
  case .rightMirrored: return .rightMirrored
  @unknown default: return .up
  }
}

// The codes match the Android module, so the app can treat both platforms alike.

internal final class RosterOcrInvalidImageException: Exception, @unchecked Sendable {
  override var code: String {
    "ERR_OCR_IMAGE"
  }
  override var reason: String {
    "Only photos saved on this device can be read"
  }
}

internal final class RosterOcrImageLoadException: Exception, @unchecked Sendable {
  override var code: String {
    "ERR_OCR_IMAGE"
  }
  override var reason: String {
    "The photo could not be opened"
  }
}

internal final class RosterOcrRecognitionFailedException: GenericException<String>, @unchecked Sendable {
  override var code: String {
    "ERR_OCR_FAILED"
  }
  override var reason: String {
    "The text in the photo could not be read: \(param)"
  }
}
