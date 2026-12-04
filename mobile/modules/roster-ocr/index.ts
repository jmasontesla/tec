/**
 * roster-ocr: a tiny native module that reads the text in a photo, on the
 * device, with Apple Vision (iOS) or Google ML Kit (Android).
 *
 * The native code is only present in a real build of the app (EAS Build or
 * `expo run`). In Expo Go and in the browser the module is missing, and
 * `isTextRecognitionAvailable` is false.
 */
import { CodedError, requireOptionalNativeModule } from 'expo';

export interface RecognizedLine {
  text: string;
  /** Left edge, in pixels of the upright image. */
  x: number;
  /** Top edge, in pixels of the upright image. */
  y: number;
  width: number;
  height: number;
}

export interface RecognizedPage {
  /** Size of the image the positions refer to. */
  width: number;
  height: number;
  lines: RecognizedLine[];
}

interface RosterOcrNativeModule {
  recognizeText(uri: string): Promise<RecognizedPage>;
}

const native = requireOptionalNativeModule<RosterOcrNativeModule>('RosterOcr');

/** True when this build of the app can read text from photos. */
export const isTextRecognitionAvailable: boolean = native != null;

/**
 * Read the text in the image at a `file://` URI.
 * Rejects with an error whose `code` is ERR_OCR_UNAVAILABLE, ERR_OCR_IMAGE or ERR_OCR_FAILED.
 * Do not show `error.message` to the user: on iOS it is wrapped in technical wording.
 */
export async function recognizeText(uri: string): Promise<RecognizedPage> {
  if (!native) {
    throw new CodedError('ERR_OCR_UNAVAILABLE', 'Reading text from photos is not available in this version of the app.');
  }
  return native.recognizeText(uri);
}
