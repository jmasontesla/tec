/**
 * Getting files in and out of the app on iOS and Android.
 * (files.web.ts provides the same functions for the browser build.)
 */
import * as DocumentPicker from 'expo-document-picker';
import { Directory, File, Paths } from 'expo-file-system';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import { Platform, Share } from 'react-native';

/** Make a string safe to use as a file name on any platform. */
export function safeFileName(name: string): string {
  const cleaned = name
    .normalize('NFKD')
    .replace(/[^\w.\- ]+/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .slice(0, 80);
  return cleaned || 'file';
}

/** Folder in the app's cache that holds the files made for sharing: backups, team files, PDF reports. */
const EXPORT_FOLDER = 'exports';

/**
 * Cache folders where the camera, the document scanner, the photo and file pickers and
 * the PDF maker leave temporary copies. ("mlkit_docscan_ui_client" is Google's scanner on Android.)
 */
const SYSTEM_TEMP_FOLDERS = ['DocumentScanner', 'mlkit_docscan_ui_client', 'ImagePicker', 'ImageManipulator', 'DocumentPicker', 'Print'];

/** How long an exported file is kept so the app it was shared with can finish reading it. */
const EXPORT_KEEP_MS = 10 * 60 * 1000;

/** Files exported since the app started, with the time each was made. */
const recentExports = new Map<string, number>();

function removeCacheFolder(name: string): void {
  try {
    const folder = new Directory(Paths.cache, name);
    if (folder.exists) folder.delete();
  } catch {
    // Best effort: the system clears the cache folder by itself in time.
  }
}

function removeFile(uri: string): void {
  try {
    const file = new File(uri);
    if (file.exists) file.delete();
  } catch {
    // Best effort, as above.
  }
}

/**
 * Delete the temporary copies of roster photos and picked files. A roster is a list of
 * children's names, so nothing should linger after it has been read. Never call this
 * while a photo is still waiting to be read.
 */
export function clearScanLeftovers(): void {
  for (const name of SYSTEM_TEMP_FOLDERS) removeCacheFolder(name);
}

/**
 * Delete every temporary file the app has made: exported backups, team files and reports,
 * and the leftovers of scanning. Called when the app starts and by "Delete all data".
 */
export function clearTempFiles(): void {
  recentExports.clear();
  removeCacheFolder(EXPORT_FOLDER);
  clearScanLeftovers();
}

/** A fresh file in the export folder. Exports that are no longer needed are deleted on the way. */
function exportFile(filename: string): File {
  const now = Date.now();
  for (const [uri, madeAt] of recentExports) {
    if (now - madeAt > EXPORT_KEEP_MS) {
      removeFile(uri);
      recentExports.delete(uri);
    }
  }
  const folder = new Directory(Paths.cache, EXPORT_FOLDER);
  if (!folder.exists) folder.create({ intermediates: true, idempotent: true });
  const file = new File(folder, safeFileName(filename));
  if (file.exists) file.delete();
  recentExports.set(file.uri, now);
  return file;
}

/**
 * Open the share sheet for a file. On iOS the call returns when the sheet is closed, so the file
 * can go straight away. Android returns at once while the other app may still be reading it;
 * there the file is deleted later (see exportFile and clearTempFiles).
 */
async function shareAndTidy(uri: string, options: Sharing.SharingOptions): Promise<void> {
  try {
    await Sharing.shareAsync(uri, options);
  } finally {
    if (Platform.OS === 'ios') {
      removeFile(uri);
      recentExports.delete(uri);
    }
  }
}

const UTI_BY_MIME: Record<string, string> = {
  'application/json': 'public.json',
  'text/csv': 'public.comma-separated-values-text',
  'text/plain': 'public.plain-text',
  'application/pdf': 'com.adobe.pdf',
};

/** Save text as a file and open the system share sheet for it (AirDrop, Messages, Mail, Files, Drive ...). */
export async function shareTextFile(filename: string, content: string, mimeType: string, dialogTitle?: string): Promise<void> {
  const file = exportFile(filename);
  file.create();
  await file.write(content);
  await shareAndTidy(file.uri, { mimeType, UTI: UTI_BY_MIME[mimeType], dialogTitle });
}

/** Turn an HTML document into a PDF and open the system share sheet for it. */
export async function sharePdf(html: string, filename: string, dialogTitle?: string): Promise<void> {
  const { uri } = await Print.printToFileAsync({ html });
  let shareUri = uri;
  try {
    // Give the PDF a meaningful name instead of the random one it is created with.
    const target = exportFile(filename.toLowerCase().endsWith('.pdf') ? filename : `${filename}.pdf`);
    await new File(uri).move(target);
    shareUri = target.uri;
  } catch {
    // Renaming is cosmetic - share the original file if it fails.
    recentExports.set(uri, Date.now());
  }
  await shareAndTidy(shareUri, { mimeType: 'application/pdf', UTI: 'com.adobe.pdf', dialogTitle });
}

/** Open the system print dialog for an HTML document. */
export async function printHtml(html: string): Promise<void> {
  await Print.printAsync({ html });
}

/** What happened to the text: handed to another app, put on the clipboard, or the user backed out. */
export type ShareTextResult = 'shared' | 'copied' | 'cancelled';

/** Share a short piece of plain text (a text summary of a game, for example). */
export async function shareText(text: string, title?: string): Promise<ShareTextResult> {
  const result = await Share.share({ message: text, title });
  // Android cannot tell whether the sheet was closed; it always reports "shared".
  return result.action === Share.dismissedAction ? 'cancelled' : 'shared';
}

export interface PickedFile {
  name: string;
  text: string;
}

/** Let the user pick a file and read it as text. Resolves null if they cancel. */
export async function pickTextFile(): Promise<PickedFile | null> {
  const result = await DocumentPicker.getDocumentAsync({
    type: ['application/json', 'text/plain', 'text/csv', 'text/comma-separated-values', '*/*'],
    copyToCacheDirectory: true,
    multiple: false,
  });
  if (result.canceled || !result.assets?.length) return null;
  const asset = result.assets[0];
  try {
    const text = await new File(asset.uri).text();
    return { name: asset.name, text };
  } finally {
    // The picker made a copy in the app's cache; it has been read, so it can go.
    if (asset.uri.startsWith(Paths.cache.uri) || asset.uri.includes('/DocumentPicker/')) removeFile(asset.uri);
  }
}

/** True when files can be shared through the system share sheet. */
export const canShareFiles = true;
