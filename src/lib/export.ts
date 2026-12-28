import type { Artifacts } from '../types';
import { extractPrimaryCode } from './diff';

export interface ExportFile {
  name: string;
  content: string;
}

const LOCAL_FILE_HEADER_SIGNATURE = 0x04034b50;
const CENTRAL_DIRECTORY_HEADER_SIGNATURE = 0x02014b50;
const END_OF_CENTRAL_DIRECTORY_SIGNATURE = 0x06054b50;
const ZIP_VERSION_NEEDED = 20;
const ZIP_VERSION_MADE_BY = 20;
const ZIP_UTF8_FLAG = 0x0800;
const ZIP_STORE_METHOD = 0;

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let crc = i;
    for (let bit = 0; bit < 8; bit++) {
      crc = (crc & 1) !== 0 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
    }
    table[i] = crc >>> 0;
  }
  return table;
})();

function computeCrc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function getDosDateTime(date: Date): { dosTime: number; dosDate: number } {
  const year = Math.max(date.getFullYear(), 1980);
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const hours = date.getHours();
  const minutes = date.getMinutes();
  const seconds = Math.floor(date.getSeconds() / 2);

  const dosTime = (hours << 11) | (minutes << 5) | seconds;
  const dosDate = ((year - 1980) << 9) | (month << 5) | day;

  return { dosTime, dosDate };
}

function sanitizeZipEntryName(name: string): string {
  const normalized = name.replace(/\\/g, '/').replace(/\0/g, '');
  const safeSegments = normalized
    .split('/')
    .map((segment) => segment.trim())
    .filter((segment) => segment.length > 0 && segment !== '.' && segment !== '..');
  return safeSegments.length > 0 ? safeSegments.join('/') : 'file.txt';
}

function sanitizeDownloadFilename(filename: string): string {
  const stripped = filename.replace(/[\\/\0\r\n]/g, '_').trim();
  return stripped.length > 0 ? stripped : 'download.txt';
}

/**
 * Builds exportable files for every non-empty artifact and the integration guide.
 */
export function buildExportFiles(artifacts: Artifacts, integrationGuide: string): ExportFile[] {
  const candidates: Array<{ name: string; content: string }> = [
    { name: 'optimized_code.py', content: extractPrimaryCode(artifacts.code).trim() },
    { name: 'requirements.txt', content: extractPrimaryCode(artifacts.requirements).trim() },
    { name: 'SKILL.md', content: extractPrimaryCode(artifacts.skill).trim() },
    { name: 'optimized_prompt.md', content: artifacts.prompt.trim() },
    { name: '429_report.md', content: artifacts.report.trim() },
    { name: 'integration_guide.md', content: integrationGuide.trim() },
  ];

  return candidates.filter((entry) => entry.content.length > 0);
}

/**
 * Creates a valid PKZIP store-mode (method 0) archive in pure TypeScript with
 * IEEE 802.3 CRC-32 checksums and UTF-8 filename flags.
 */
export function createZipBytes(files: ExportFile[]): Uint8Array {
  const encoder = new TextEncoder();
  const { dosTime, dosDate } = getDosDateTime(new Date());

  interface EncodedEntry {
    nameBytes: Uint8Array;
    dataBytes: Uint8Array;
    crc32: number;
    localHeaderOffset: number;
  }

  const entries: EncodedEntry[] = [];
  let localSectionSize = 0;
  let centralDirectorySize = 0;

  for (const file of files) {
    const safeName = sanitizeZipEntryName(file.name);
    const nameBytes = encoder.encode(safeName);
    const dataBytes = encoder.encode(file.content);
    const crc32 = computeCrc32(dataBytes);

    entries.push({
      nameBytes,
      dataBytes,
      crc32,
      localHeaderOffset: localSectionSize,
    });

    localSectionSize += 30 + nameBytes.length + dataBytes.length;
    centralDirectorySize += 46 + nameBytes.length;
  }

  const totalSize = localSectionSize + centralDirectorySize + 22;
  const output = new Uint8Array(totalSize);
  const view = new DataView(output.buffer, output.byteOffset, output.byteLength);

  let offset = 0;

  // 1. Local file headers + raw file payloads
  for (const entry of entries) {
    view.setUint32(offset, LOCAL_FILE_HEADER_SIGNATURE, true);
    view.setUint16(offset + 4, ZIP_VERSION_NEEDED, true);
    view.setUint16(offset + 6, ZIP_UTF8_FLAG, true);
    view.setUint16(offset + 8, ZIP_STORE_METHOD, true);
    view.setUint16(offset + 10, dosTime, true);
    view.setUint16(offset + 12, dosDate, true);
    view.setUint32(offset + 14, entry.crc32, true);
    view.setUint32(offset + 18, entry.dataBytes.length, true);
    view.setUint32(offset + 22, entry.dataBytes.length, true);
    view.setUint16(offset + 26, entry.nameBytes.length, true);
    view.setUint16(offset + 28, 0, true);
    offset += 30;

    output.set(entry.nameBytes, offset);
    offset += entry.nameBytes.length;

    output.set(entry.dataBytes, offset);
    offset += entry.dataBytes.length;
  }

  // 2. Central directory headers
  const centralDirectoryOffset = offset;
  for (const entry of entries) {
    view.setUint32(offset, CENTRAL_DIRECTORY_HEADER_SIGNATURE, true);
    view.setUint16(offset + 4, ZIP_VERSION_MADE_BY, true);
    view.setUint16(offset + 6, ZIP_VERSION_NEEDED, true);
    view.setUint16(offset + 8, ZIP_UTF8_FLAG, true);
    view.setUint16(offset + 10, ZIP_STORE_METHOD, true);
    view.setUint16(offset + 12, dosTime, true);
    view.setUint16(offset + 14, dosDate, true);
    view.setUint32(offset + 16, entry.crc32, true);
    view.setUint32(offset + 20, entry.dataBytes.length, true);
    view.setUint32(offset + 24, entry.dataBytes.length, true);
    view.setUint16(offset + 28, entry.nameBytes.length, true);
    view.setUint16(offset + 30, 0, true); // extra field length
    view.setUint16(offset + 32, 0, true); // file comment length
    view.setUint16(offset + 34, 0, true); // disk number start
    view.setUint16(offset + 36, 0, true); // internal file attributes
    view.setUint32(offset + 38, 0, true); // external file attributes
    view.setUint32(offset + 42, entry.localHeaderOffset, true);
    offset += 46;

    output.set(entry.nameBytes, offset);
    offset += entry.nameBytes.length;
  }

  // 3. End of central directory record (EOCD)
  view.setUint32(offset, END_OF_CENTRAL_DIRECTORY_SIGNATURE, true);
  view.setUint16(offset + 4, 0, true); // number of this disk
  view.setUint16(offset + 6, 0, true); // disk with start of central directory
  view.setUint16(offset + 8, entries.length, true); // entries on this disk
  view.setUint16(offset + 10, entries.length, true); // total entries
  view.setUint32(offset + 12, centralDirectorySize, true);
  view.setUint32(offset + 16, centralDirectoryOffset, true);
  view.setUint16(offset + 20, 0, true); // archive comment length

  return output;
}

export function createZipBlob(files: ExportFile[]): Blob {
  const bytes = createZipBytes(files);
  const buffer = bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength
  ) as ArrayBuffer;
  return new Blob([buffer], { type: 'application/zip' });
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  if (
    typeof document === 'undefined' ||
    typeof URL === 'undefined' ||
    typeof URL.createObjectURL !== 'function'
  ) {
    return;
  }

  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = sanitizeDownloadFilename(filename);
  anchor.rel = 'noopener';
  anchor.style.display = 'none';

  document.body?.appendChild(anchor);
  anchor.click();
  anchor.remove();

  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1000);
}

export function downloadTextFile(filename: string, content: string): void {
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  triggerBlobDownload(blob, filename);
}

export function downloadZipBundle(
  files: ExportFile[],
  zipName = 'vertex-ai-429-optimized.zip'
): void {
  const blob = createZipBlob(files);
  triggerBlobDownload(blob, zipName);
}
