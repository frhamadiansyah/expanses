import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';

/**
 * Hands a backup to the iOS share sheet ("Save to Files", AirDrop, Mail…). A blob `<a download>` does
 * nothing in Capacitor's WKWebView — it implements no WKDownloadDelegate — so the bytes are written to
 * the app's cache directory natively and shared by file URL.
 */
export async function shareBackup(bytes: Uint8Array, filename: string): Promise<void> {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  const { uri } = await Filesystem.writeFile({ path: filename, data: btoa(binary), directory: Directory.Cache });
  await Share.share({ title: filename, files: [uri] });
}

/** Several files to the share sheet at once: "Save to Files" puts them in one folder, side by side. */
export async function shareFiles(files: { bytes: Uint8Array; filename: string }[]): Promise<void> {
  const uris: string[] = [];
  for (const { bytes, filename } of files) {
    let binary = '';
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    uris.push((await Filesystem.writeFile({ path: filename, data: btoa(binary), directory: Directory.Cache })).uri);
  }
  await Share.share({ title: files[0]?.filename, files: uris });
}
