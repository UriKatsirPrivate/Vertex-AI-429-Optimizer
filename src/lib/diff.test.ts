import { describe, expect, it } from 'vitest';
import { computeLineDiff, extractPrimaryCode } from './diff';

describe('extractPrimaryCode', () => {
  it('extracts a single fenced code block without fence markers', () => {
    const input = [
      'Here is the optimized implementation:',
      '',
      '```python',
      'import asyncio',
      '',
      'async def run():',
      '    return "ok"',
      '```',
      '',
      'Call `run()` inside your app.',
    ].join('\n');

    expect(extractPrimaryCode(input)).toBe('import asyncio\n\nasync def run():\n    return "ok"');
  });

  it('joins multiple fenced code blocks with double newlines', () => {
    const input = [
      'Part 1:',
      '```python',
      'a = 1',
      '```',
      'Part 2:',
      '```python',
      'b = 2',
      '```',
    ].join('\n');

    expect(extractPrimaryCode(input)).toBe('a = 1\n\nb = 2');
  });

  it('preserves inner triple-backtick fences inside a 4-backtick outer fence', () => {
    const input = [
      '````markdown',
      '---',
      'name: 429-resilience-optimizer',
      '---',
      '```python',
      'print("nested")',
      '```',
      '````',
    ].join('\n');

    expect(extractPrimaryCode(input)).toBe(
      ['---', 'name: 429-resilience-optimizer', '---', '```python', 'print("nested")', '```'].join(
        '\n'
      )
    );
  });

  it('returns trimmed raw input when no fenced blocks exist', () => {
    expect(extractPrimaryCode('  import os\nprint(1)  \n')).toBe('import os\nprint(1)');
    expect(extractPrimaryCode('   ')).toBe('');
  });

  it('extracts tilde-fenced code blocks including nested fences', () => {
    const single = [
      'Example:',
      '~~~python',
      'def fetch():',
      '    return 1',
      '~~~',
    ].join('\n');
    expect(extractPrimaryCode(single)).toBe('def fetch():\n    return 1');

    const nested = [
      '~~~~markdown',
      '# Outer',
      '~~~python',
      'print("inner tilde")',
      '~~~',
      '```python',
      'print("inner backtick")',
      '```',
      '~~~~',
    ].join('\n');
    expect(extractPrimaryCode(nested)).toBe(
      ['# Outer', '~~~python', 'print("inner tilde")', '~~~', '```python', 'print("inner backtick")', '```'].join(
        '\n'
      )
    );
  });

  it('handles unclosed streaming fences for both backticks and tildes', () => {
    const unclosedBacktick = 'Intro\n```python\nasync def stream():\n    return 1';
    expect(extractPrimaryCode(unclosedBacktick)).toBe('async def stream():\n    return 1');

    const unclosedTilde = 'Intro\n~~~python\nasync def stream():\n    return 2';
    expect(extractPrimaryCode(unclosedTilde)).toBe('async def stream():\n    return 2');
  });

  it('rejects CommonMark backtick fence openers whose info string contains backticks', () => {
    const inlineTicks = '```inline `code` example\nnot a fenced block';
    expect(extractPrimaryCode(inlineTicks)).toBe(inlineTicks);
  });
});

describe('computeLineDiff', () => {
  it('handles identical texts with zero additions and removals', () => {
    const text = 'line 1\nline 2\nline 3';
    const result = computeLineDiff(text, text);

    expect(result.added).toBe(0);
    expect(result.removed).toBe(0);
    expect(result.unchanged).toBe(3);
    expect(result.lines).toEqual([
      { type: 'equal', text: 'line 1', oldLineNumber: 1, newLineNumber: 1 },
      { type: 'equal', text: 'line 2', oldLineNumber: 2, newLineNumber: 2 },
      { type: 'equal', text: 'line 3', oldLineNumber: 3, newLineNumber: 3 },
    ]);
  });

  it('handles pure additions', () => {
    const result = computeLineDiff('a\nc', 'a\nb\nc\nd');

    expect(result.added).toBe(2);
    expect(result.removed).toBe(0);
    expect(result.unchanged).toBe(2);
    expect(result.lines).toEqual([
      { type: 'equal', text: 'a', oldLineNumber: 1, newLineNumber: 1 },
      { type: 'add', text: 'b', oldLineNumber: null, newLineNumber: 2 },
      { type: 'equal', text: 'c', oldLineNumber: 2, newLineNumber: 3 },
      { type: 'add', text: 'd', oldLineNumber: null, newLineNumber: 4 },
    ]);
  });

  it('handles pure removals', () => {
    const result = computeLineDiff('a\nb\nc\nd', 'a\nd');

    expect(result.added).toBe(0);
    expect(result.removed).toBe(2);
    expect(result.unchanged).toBe(2);
    expect(result.lines).toEqual([
      { type: 'equal', text: 'a', oldLineNumber: 1, newLineNumber: 1 },
      { type: 'remove', text: 'b', oldLineNumber: 2, newLineNumber: null },
      { type: 'remove', text: 'c', oldLineNumber: 3, newLineNumber: null },
      { type: 'equal', text: 'd', oldLineNumber: 4, newLineNumber: 2 },
    ]);
  });

  it('handles mixed edits with accurate 1-based line numbers', () => {
    const before = 'import os\nclient = old()\nprint("hi")\nreturn 1';
    const after = 'import os\nimport asyncio\nclient = new()\nprint("hi")\nreturn 2';

    const result = computeLineDiff(before, after);

    expect(result.unchanged).toBe(2);
    expect(result.removed).toBe(2);
    expect(result.added).toBe(3);
    expect(result.lines).toEqual([
      { type: 'equal', text: 'import os', oldLineNumber: 1, newLineNumber: 1 },
      { type: 'remove', text: 'client = old()', oldLineNumber: 2, newLineNumber: null },
      { type: 'add', text: 'import asyncio', oldLineNumber: null, newLineNumber: 2 },
      { type: 'add', text: 'client = new()', oldLineNumber: null, newLineNumber: 3 },
      { type: 'equal', text: 'print("hi")', oldLineNumber: 3, newLineNumber: 4 },
      { type: 'remove', text: 'return 1', oldLineNumber: 4, newLineNumber: null },
      { type: 'add', text: 'return 2', oldLineNumber: null, newLineNumber: 5 },
    ]);
  });

  it('handles empty before, empty after, and both empty cleanly', () => {
    expect(computeLineDiff('', '')).toEqual({
      lines: [],
      added: 0,
      removed: 0,
      unchanged: 0,
    });

    const addedOnly = computeLineDiff('', 'first\nsecond');
    expect(addedOnly).toEqual({
      lines: [
        { type: 'add', text: 'first', oldLineNumber: null, newLineNumber: 1 },
        { type: 'add', text: 'second', oldLineNumber: null, newLineNumber: 2 },
      ],
      added: 2,
      removed: 0,
      unchanged: 0,
    });

    const removedOnly = computeLineDiff('first\nsecond', '');
    expect(removedOnly).toEqual({
      lines: [
        { type: 'remove', text: 'first', oldLineNumber: 1, newLineNumber: null },
        { type: 'remove', text: 'second', oldLineNumber: 2, newLineNumber: null },
      ],
      added: 0,
      removed: 2,
      unchanged: 0,
    });
  });

  it('normalizes CRLF and CR line endings before diffing', () => {
    const result = computeLineDiff('a\r\nb\rc', 'a\nb\nc');
    expect(result.added).toBe(0);
    expect(result.removed).toBe(0);
    expect(result.unchanged).toBe(3);
  });

  it('falls back cleanly on inputs with > 1,500 differing lines while preserving prefix/suffix', () => {
    const oldMid = Array.from({ length: 1600 }, (_, i) => `old-${i}`);
    const newMid = Array.from({ length: 1600 }, (_, i) => `new-${i}`);
    const before = ['header', ...oldMid, 'footer'].join('\n');
    const after = ['header', ...newMid, 'footer'].join('\n');

    const result = computeLineDiff(before, after);

    expect(result.unchanged).toBe(2);
    expect(result.removed).toBe(1600);
    expect(result.added).toBe(1600);
    expect(result.lines[0]).toEqual({
      type: 'equal',
      text: 'header',
      oldLineNumber: 1,
      newLineNumber: 1,
    });
    expect(result.lines[result.lines.length - 1]).toEqual({
      type: 'equal',
      text: 'footer',
      oldLineNumber: 1602,
      newLineNumber: 1602,
    });
  });
});
