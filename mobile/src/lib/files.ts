/**
 * Getting files in and out of the app on iOS and Android.
 * (files.web.ts provides the same functions for the browser build.)
 */
import * as DocumentPicker from 'expo-document-picker';
import { File, Paths } from 'expo-file-system';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import { Share } from 'react-native';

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

function cacheFile(filename: string): File {
  const file = new File(Paths.cache, safeFileName(filename));
  if (file.exists) file.delete();
  return file;
}

const UTI_BY_MIME: Record<string, string> = {
  'application/json': 'public.json',
  'text/csv': 'public.comma-separated-values-text',
  'text/plain': 'public.plain-text',
  'application/pdf': 'com.adobe.pdf',
};

/** Save text as a file and open the system share sheet for it (AirDrop, Messages, Mail, Files, Drive ...). */
export async function shareTextFile(filename: string, content: string, mimeType: string, dialogTitle?: string): Promise<void> {
  const file = cacheFile(filename);
  file.create();
  await file.write(content);
  await Sharing.shareAsync(file.uri, { mimeType, UTI: UTI_BY_MIME[mimeType], dialogTitle });
}

/** Turn an HTML document into a PDF and open the system share sheet for it. */
export async function sharePdf(html: string, filename: string, dialogTitle?: string): Promise<void> {
  const { uri } = await Print.printToFileAsync({ html });
  let shareUri = uri;
  try {
    // Give the PDF a meaningful name instead of the random one it is created with.
    const target = cacheFile(filename.toLowerCase().endsWith('.pdf') ? filename : `${filename}.pdf`);
    await new File(uri).move(target);
    shareUri = target.uri;
  } catch {
    // Renaming is cosmetic - share the original file if it fails.
  }
  await Sharing.shareAsync(shareUri, { mimeType: 'application/pdf', UTI: 'com.adobe.pdf', dialogTitle });
}

/** Open the system print dialog for an HTML document. */
export async function printHtml(html: string): Promise<void> {
  await Print.printAsync({ html });
}

/** Share a short piece of plain text (a text summary of a game, for example). */
export async function shareText(text: string, title?: string): Promise<void> {
  await Share.share({ message: text, title });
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
  const text = await new File(asset.uri).text();
  return { name: asset.name, text };
}

/** True when files can be shared through the system share sheet. */
export const canShareFiles = true;
