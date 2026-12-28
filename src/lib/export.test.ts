import { describe, expect, it } from 'vitest';
import type { Artifacts } from '../types';
import {
  buildExportFiles,
  createZipBlob,
  createZipBytes,
  downloadTextFile,
  downloadZipBundle,
} from './export';

interface ParsedZipEntry {
  name: string;
  content: string;
  localCrc32: number;
  centralCrc32: number;
  flags: number;
  compressionMethod: number;
}

function parseStoreZip(bytes: Uint8Array): ParsedZipEntry[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const decoder = new TextDecoder();

  // Locate EOCD at end of archive (no archive comment)
  const eocdOffset = bytes.length - 22;
  expect(view.getUint32(eocdOffset, true)).toBe(0x06054b50);

  const entryCount = view.getUint16(eocdOffset + 10, true);
  const centralDirSize = view.getUint32(eocdOffset + 12, true);
  const centralDirOffset = view.getUint32(eocdOffset + 16, true);
  expect(centralDirOffset + centralDirSize).toBe(eocdOffset);

  const entries: ParsedZipEntry[] = [];
  let cdOffset = centralDirOffset;

  for (let i = 0; i < entryCount; i++) {
    expect(view.getUint32(cdOffset, true)).toBe(0x02014b50);
    const cdFlags = view.getUint16(cdOffset + 8, true);
    const cdMethod = view.getUint16(cdOffset + 10, true);
    const centralCrc32 = view.getUint32(cdOffset + 16, true);
    const compressedSize = view.getUint32(cdOffset + 20, true);
    const uncompressedSize = view.getUint32(cdOffset + 24, true);
    const nameLen = view.getUint16(cdOffset + 28, true);
    const extraLen = view.getUint16(cdOffset + 30, true);
    const commentLen = view.getUint16(cdOffset + 32, true);
    const localHeaderOffset = view.getUint32(cdOffset + 42, true);

    const cdName = decoder.decode(bytes.subarray(cdOffset + 46, cdOffset + 46 + nameLen));
    cdOffset += 46 + nameLen + extraLen + commentLen;

    // Verify local file header
    expect(view.getUint32(localHeaderOffset, true)).toBe(0x04034b50);
    const localFlags = view.getUint16(localHeaderOffset + 6, true);
    const localMethod = view.getUint16(localHeaderOffset + 8, true);
    const localCrc32 = view.getUint32(localHeaderOffset + 14, true);
    const localCompressedSize = view.getUint32(localHeaderOffset + 18, true);
    const localUncompressedSize = view.getUint32(localHeaderOffset + 22, true);
    const localNameLen = view.getUint16(localHeaderOffset + 26, true);
    const localExtraLen = view.getUint16(localHeaderOffset + 28, true);

    expect(localFlags).toBe(cdFlags);
    expect(localMethod).toBe(cdMethod);
    expect(localCompressedSize).toBe(compressedSize);
    expect(localUncompressedSize).toBe(uncompressedSize);

    const localName = decoder.decode(
      bytes.subarray(localHeaderOffset + 30, localHeaderOffset + 30 + localNameLen)
    );
    expect(localName).toBe(cdName);

    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const content = decoder.decode(bytes.subarray(dataStart, dataStart + uncompressedSize));

    entries.push({
      name: cdName,
      content,
      localCrc32,
      centralCrc32,
      flags: localFlags,
      compressionMethod: localMethod,
    });
  }

  expect(cdOffset).toBe(eocdOffset);
  return entries;
}

describe('buildExportFiles', () => {
  it('filters empty artifacts and strips code fences for code, requirements, and skill', () => {
    const artifacts: Artifacts = {
      code: 'Intro text\n```python\nasync def run():\n    return 42\n```',
      requirements: '```text\ngoogle-genai\ntenacity\n```',
      skill: '```markdown\n---\nname: 429-opt\n---\n# Skill\n```',
      prompt: '  Summarize concisely.  ',
      report: '   ',
    };

    const files = buildExportFiles(artifacts, '\n# Integration Guide\nUse ADC.\n');

    expect(files).toEqual([
      { name: 'optimized_code.py', content: 'async def run():\n    return 42' },
      { name: 'requirements.txt', content: 'google-genai\ntenacity' },
      { name: 'SKILL.md', content: '---\nname: 429-opt\n---\n# Skill' },
      { name: 'optimized_prompt.md', content: 'Summarize concisely.' },
      { name: 'integration_guide.md', content: '# Integration Guide\nUse ADC.' },
    ]);
  });

  it('returns an empty array when all artifacts and guide are empty', () => {
    const empty: Artifacts = {
      prompt: '',
      code: '   ',
      report: '',
      requirements: '',
      skill: '',
    };

    expect(buildExportFiles(empty, '')).toEqual([]);
  });
});

describe('createZipBytes & createZipBlob', () => {
  it('produces valid PKZIP magic signatures, accurate IEEE CRC-32, and readable UTF-8 entries', () => {
    const files = [
      { name: 'check.txt', content: '123456789' },
      { name: 'optimized_code.py', content: '# café 🚀\nprint("hello")\n' },
      { name: 'SKILL.md', content: '---\nname: optimizer\n---\n' },
    ];

    const zipBytes = createZipBytes(files);

    // Local file header magic PK\x03\x04
    expect(zipBytes[0]).toBe(0x50);
    expect(zipBytes[1]).toBe(0x4b);
    expect(zipBytes[2]).toBe(0x03);
    expect(zipBytes[3]).toBe(0x04);

    // EOCD magic PK\x05\x06 at end
    const eocdStart = zipBytes.length - 22;
    expect(zipBytes[eocdStart]).toBe(0x50);
    expect(zipBytes[eocdStart + 1]).toBe(0x4b);
    expect(zipBytes[eocdStart + 2]).toBe(0x05);
    expect(zipBytes[eocdStart + 3]).toBe(0x06);

    const parsed = parseStoreZip(zipBytes);
    expect(parsed).toHaveLength(3);

    // IEEE 802.3 CRC-32 standard check vector: crc32("123456789") === 0xCBF43926
    expect(parsed[0].name).toBe('check.txt');
    expect(parsed[0].content).toBe('123456789');
    expect(parsed[0].localCrc32).toBe(0xcbf43926);
    expect(parsed[0].centralCrc32).toBe(0xcbf43926);
    expect(parsed[0].flags).toBe(0x0800);
    expect(parsed[0].compressionMethod).toBe(0);

    // UTF-8 multi-byte content round-trip
    expect(parsed[1].name).toBe('optimized_code.py');
    expect(parsed[1].content).toBe('# café 🚀\nprint("hello")\n');
    expect(parsed[1].localCrc32).toBe(parsed[1].centralCrc32);

    expect(parsed[2].name).toBe('SKILL.md');
    expect(parsed[2].content).toBe('---\nname: optimizer\n---\n');
  });

  it('sanitizes traversal segments in ZIP entry names', () => {
    const zipBytes = createZipBytes([{ name: '../../etc/passwd', content: 'safe' }]);
    const parsed = parseStoreZip(zipBytes);
    expect(parsed[0].name).toBe('etc/passwd');
    expect(parsed[0].content).toBe('safe');
  });

  it('wraps ZIP bytes cleanly in a Blob with application/zip MIME type', async () => {
    const files = [{ name: 'requirements.txt', content: 'google-genai\n' }];
    const blob = createZipBlob(files);

    expect(blob).toBeInstanceOf(Blob);
    expect(blob.type).toBe('application/zip');
    expect(blob.size).toBe(createZipBytes(files).length);

    const buffer = new Uint8Array(await blob.arrayBuffer());
    const parsed = parseStoreZip(buffer);
    expect(parsed[0].name).toBe('requirements.txt');
    expect(parsed[0].content).toBe('google-genai\n');
  });

  it('no-ops cleanly in non-DOM environments for download helpers', () => {
    expect(() => downloadTextFile('test.txt', 'hello')).not.toThrow();
    expect(() => downloadZipBundle([{ name: 'a.txt', content: 'b' }])).not.toThrow();
  });
});
