/**
 * Turning a paper roster into players: take or choose a photo, read its text
 * on the device, and hand the text to the roster parser.
 *
 * Reading text needs the app's own native code (modules/roster-ocr), which is
 * present in real builds of the app but not in Expo Go or the browser preview.
 * `canReadRosterPhotos` tells screens whether to offer the photo options.
 */
import { CameraView } from 'expo-camera';
import { File, Paths } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import { Platform } from 'react-native';

import { parseRosterLines, type OcrLine, type ParsedPlayer, type RosterParseResult } from '@/domain/rosterParser';

import { isTextRecognitionAvailable, recognizeText } from '../../modules/roster-ocr';

import { clearScanLeftovers } from './files';

/** True when this build can read the text in a photo. */
export const canReadRosterPhotos: boolean = isTextRecognitionAvailable;

export type CaptureResult =
  | { status: 'ok'; uris: string[] }
  | { status: 'cancelled' }
  /** Camera permission was refused. `canAskAgain` is false once the system stops showing the prompt. */
  | { status: 'denied'; canAskAgain: boolean };

/** Longest edge, in pixels, of the image handed to text recognition. */
const MAX_EDGE = 2400;

/**
 * Photograph a paper roster. Uses the system document scanner when there is
 * one (it finds the page edges and straightens the page), otherwise the
 * ordinary camera.
 */
export async function captureRosterPages(): Promise<CaptureResult> {
  // The iOS document scanner uses the camera inside the app, so ask first; Android's runs in Google Play services.
  if (Platform.OS === 'ios') {
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) return { status: 'denied', canAskAgain: permission.canAskAgain };
  }

  if (CameraView.isDocumentScannerAvailable) {
    try {
      const scan = await CameraView.scanDocumentAsync({ requestPdf: false, quality: 1 });
      if (scan == null) return { status: 'cancelled' };
      if (scan.pages.length > 0) return { status: 'ok', uris: scan.pages };
    } catch {
      // The scanner is missing or could not start (for example, no Google Play services): use the plain camera.
    }
  }

  const permission = await ImagePicker.requestCameraPermissionsAsync();
  if (!permission.granted) return { status: 'denied', canAskAgain: permission.canAskAgain };
  const shot = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 1 });
  if (shot.canceled || !shot.assets?.length) return { status: 'cancelled' };
  return { status: 'ok', uris: shot.assets.map((asset) => asset.uri) };
}

/** Choose one or more existing photos or screenshots of a roster. */
export async function pickRosterPhotos(): Promise<CaptureResult> {
  const picked = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    quality: 1,
    allowsMultipleSelection: true,
    selectionLimit: 6,
    orderedSelection: true,
  });
  if (picked.canceled || !picked.assets?.length) return { status: 'cancelled' };
  return { status: 'ok', uris: picked.assets.map((asset) => asset.uri) };
}

/** Make an upright, reasonably sized JPEG copy (also converts HEIC photos). */
async function prepareImage(uri: string): Promise<string> {
  const context = ImageManipulator.manipulate(uri, { maxWidth: MAX_EDGE, maxHeight: MAX_EDGE });
  try {
    const image = await context.renderAsync();
    try {
      const saved = await image.saveAsync({ format: SaveFormat.JPEG, compress: 0.9 });
      return saved.uri;
    } finally {
      image.release();
    }
  } finally {
    context.release();
  }
}

/**
 * Delete a temporary photo once it has been read. A roster is a list of
 * children's names, so no copy should linger on the phone. Only files inside
 * the app's own cache folder are touched - never the user's photo library.
 */
function discardTempPhoto(uri: string): void {
  try {
    if (!uri.startsWith(Paths.cache.uri)) return;
    const file = new File(uri);
    if (file.exists) file.delete();
  } catch {
    // Best effort: the system clears the cache folder by itself in time.
  }
}

/** Read the text lines in one image. */
export async function readImageLines(uri: string): Promise<OcrLine[]> {
  const prepared = await prepareImage(uri);
  let page;
  try {
    page = await recognizeText(prepared);
  } finally {
    if (prepared !== uri) discardTempPhoto(prepared);
  }
  return page.lines
    .filter((line) => line.text.trim().length > 0)
    .map((line) => ({
      text: line.text,
      box: { x: line.x, y: line.y, width: line.width, height: line.height },
    }));
}

/** Combine the results of several pages into one list, dropping exact repeats. */
export function mergeRosterResults(results: readonly RosterParseResult[]): RosterParseResult {
  const players: ParsedPlayer[] = [];
  const skipped: string[] = [];
  const seen = new Set<string>();
  for (const result of results) {
    for (const player of result.players) {
      const key = `${player.number}|${player.name.toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);
      players.push(player);
    }
    skipped.push(...result.skipped);
  }
  return {
    players,
    skipped,
    numbersLookSequential: results.length > 0 && results.every((r) => r.numbersLookSequential),
  };
}

export interface RosterScan extends RosterParseResult {
  /** How many lines of text were found in the photos, before working out which are players. */
  linesRead: number;
}

/**
 * Read every photo and work out the players. Pages are read in order. The
 * photos handed in are temporary copies made by the camera or the photo
 * picker; they are deleted afterwards, whether or not reading worked.
 */
export async function readRosterFromImages(uris: readonly string[]): Promise<RosterScan> {
  const results: RosterParseResult[] = [];
  let linesRead = 0;
  try {
    for (const uri of uris) {
      const lines = await readImageLines(uri);
      linesRead += lines.length;
      results.push(parseRosterLines(lines));
    }
  } finally {
    for (const uri of uris) discardTempPhoto(uri);
    // The scanner and the pickers keep their own copies of each page as well (on Android the
    // original stays behind when the page is handed to the app). Every page has been read by now.
    clearScanLeftovers();
  }
  return { ...mergeRosterResults(results), linesRead };
}
