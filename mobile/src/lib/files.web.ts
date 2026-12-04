/**
 * Browser versions of the file helpers (used by the web build, which exists
 * mainly for previewing and automated testing).
 */
import * as DocumentPicker from 'expo-document-picker';

export function safeFileName(name: string): string {
  const cleaned = name
    .normalize('NFKD')
    .replace(/[^\w.\- ]+/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .slice(0, 80);
  return cleaned || 'file';
}

/** Download text as a file. */
export async function shareTextFile(filename: string, content: string, mimeType: string): Promise<void> {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = safeFileName(filename);
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Open the browser's print dialog for an HTML document (which offers "Save as PDF"). */
export async function printHtml(html: string): Promise<void> {
  const frame = document.createElement('iframe');
  frame.style.position = 'fixed';
  frame.style.right = '0';
  frame.style.bottom = '0';
  frame.style.width = '0';
  frame.style.height = '0';
  frame.style.border = '0';
  frame.setAttribute('data-testid', 'print-frame');
  frame.srcdoc = html;
  await new Promise<void>((resolve) => {
    frame.onload = () => resolve();
    document.body.appendChild(frame);
  });
  frame.contentWindow?.focus();
  frame.contentWindow?.print();
  setTimeout(() => frame.remove(), 60_000);
}

/** The browser has no share sheet for a PDF: open the print dialog, which offers "Save as PDF". */
export async function sharePdf(html: string, _filename?: string, _dialogTitle?: string): Promise<void> {
  await printHtml(html);
}

/** What happened to the text: handed to another app, put on the clipboard, or the user backed out. */
export type ShareTextResult = 'shared' | 'copied' | 'cancelled';

/**
 * Share a short piece of plain text. Uses the browser's share sheet where there is one,
 * otherwise copies the text. Throws when the browser can do neither.
 */
export async function shareText(text: string, title?: string): Promise<ShareTextResult> {
  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      await navigator.share({ text, title });
      return 'shared';
    } catch (error) {
      // Closing the share sheet is a decision, not a failure: do not copy behind the user's back.
      if ((error as { name?: string } | null)?.name === 'AbortError') return 'cancelled';
      // Anything else (sharing not allowed here): fall through to the clipboard.
    }
  }
  if (typeof navigator === 'undefined' || typeof navigator.clipboard?.writeText !== 'function') {
    throw new Error('This browser cannot share or copy text.');
  }
  await navigator.clipboard.writeText(text);
  return 'copied';
}

export interface PickedFile {
  name: string;
  text: string;
}

export async function pickTextFile(): Promise<PickedFile | null> {
  const result = await DocumentPicker.getDocumentAsync({ type: '*/*', multiple: false, base64: false });
  if (result.canceled || !result.assets?.length) return null;
  const asset = result.assets[0];
  if (!asset.file) return null;
  return { name: asset.name, text: await asset.file.text() };
}

export const canShareFiles = false;

/** The browser build keeps no temporary files. */
export function clearScanLeftovers(): void {}

/** The browser build keeps no temporary files. */
export function clearTempFiles(): void {}
