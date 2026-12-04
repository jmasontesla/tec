package expo.modules.rosterocr

import android.net.Uri
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File

/**
 * Reads the text in a photo with Google ML Kit's on-device text recognizer.
 * Everything happens on the device; the photo is never uploaded.
 */
class RosterOcrModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("RosterOcr")

    // Resolves { width, height, lines: [{ text, x, y, width, height }] }.
    // Positions are in pixels of the upright image, measured from its top-left corner.
    AsyncFunction("recognizeText") { uri: String, promise: Promise ->
      recognizeText(uri, promise)
    }
  }

  private fun recognizeText(uri: String, promise: Promise) {
    val context = appContext.reactContext
    if (context == null) {
      promise.reject("ERR_OCR_UNAVAILABLE", "The app is not ready to read photos yet.", null)
      return
    }

    val image = try {
      val parsed = if (uri.startsWith("/")) Uri.fromFile(File(uri)) else Uri.parse(uri)
      InputImage.fromFilePath(context, parsed)
    } catch (error: Throwable) {
      // Throwable on purpose: a very large photo fails with OutOfMemoryError, which is not an Exception.
      promise.reject("ERR_OCR_IMAGE", "The photo could not be opened.", error)
      return
    }

    // ML Kit reports positions for the upright image.
    val sideways = image.rotationDegrees == 90 || image.rotationDegrees == 270
    val width = if (sideways) image.height else image.width
    val height = if (sideways) image.width else image.height

    val recognizer = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS)
    try {
      recognizer.process(image)
        .addOnSuccessListener { result ->
          val lines = ArrayList<Map<String, Any>>()
          for (block in result.textBlocks) {
            for (line in block.lines) {
              val box = line.boundingBox ?: continue
              lines.add(
                mapOf(
                  "text" to line.text,
                  "x" to box.left.toDouble(),
                  "y" to box.top.toDouble(),
                  "width" to box.width().toDouble(),
                  "height" to box.height().toDouble()
                )
              )
            }
          }
          promise.resolve(
            mapOf(
              "width" to width.toDouble(),
              "height" to height.toDouble(),
              "lines" to lines
            )
          )
        }
        .addOnFailureListener { error ->
          promise.reject("ERR_OCR_FAILED", error.message ?: "The text in the photo could not be read.", error)
        }
        .addOnCompleteListener {
          recognizer.close()
        }
    } catch (error: Throwable) {
      recognizer.close()
      promise.reject("ERR_OCR_FAILED", error.message ?: "The text in the photo could not be read.", error)
    }
  }
}
