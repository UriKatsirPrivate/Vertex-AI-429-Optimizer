import { describe, expect, it } from 'vitest';
import { parseArtifacts } from './parser';

describe('parseArtifacts', () => {
  it('parses a standard 5-section response with conversational preamble', () => {
    const input = [
      'Here is your optimized setup for preventing 429 errors.',
      '',
      '## 1. Optimized Prompt',
      'Summarize the policy concisely.',
      '',
      '## 2. Optimized Code',
      '```python',
      'async def analyze_document(query: str):',
      '    return query',
      '```',
      '',
      '## 3. 429 Error Reduction Report',
      '### Smart Retries',
      'Uses exponential backoff with jitter.',
      '',
      '## 4. requirements.txt',
      '```text',
      'google-genai',
      'tenacity',
      '```',
      '',
      '## 5. Skill Files',
      '```markdown',
      '---',
      'name: 429-resilience-optimizer',
      'description: Prevents HTTP 429 errors.',
      '---',
      '# Skill',
      '```',
    ].join('\n');

    const result = parseArtifacts(input);

    expect(result.hasArtifacts).toBe(true);
    expect(result.streamingSection).toBe('skill');
    expect(result.conversational).toBe('Here is your optimized setup for preventing 429 errors.');
    expect(result.prompt).toBe('Summarize the policy concisely.');
    expect(result.code).toContain('async def analyze_document(query: str):');
    expect(result.report).toContain('### Smart Retries');
    expect(result.requirements).toContain('google-genai\ntenacity');
    expect(result.skill).toContain('name: 429-resilience-optimizer');
  });

  it('handles preamble-only streaming before any artifact heading appears', () => {
    const input = 'Analyzing your code and looking up the latest Vertex AI best practices...';
    const result = parseArtifacts(input);

    expect(result.hasArtifacts).toBe(false);
    expect(result.streamingSection).toBe('preamble');
    expect(result.conversational).toBe(input);
    expect(result.prompt).toBe('');
    expect(result.code).toBe('');
    expect(result.report).toBe('');
    expect(result.requirements).toBe('');
    expect(result.skill).toBe('');
  });

  it('handles zero-preamble output starting directly with an artifact heading', () => {
    const input = [
      '## 1. Optimized Prompt',
      'Extract key policy rules.',
      '',
      '## 2. Optimized Code',
      '```python',
      'def analyze_document(q): return q',
      '```',
    ].join('\n');

    const result = parseArtifacts(input);

    expect(result.hasArtifacts).toBe(true);
    expect(result.conversational).toBe('');
    expect(result.prompt).toBe('Extract key policy rules.');
    expect(result.code).toContain('def analyze_document(q): return q');
  });

  it('does not split sections on headings inside fenced code blocks (backticks and tildes)', () => {
    const input = [
      'Done.',
      '',
      '## 3. 429 Error Reduction Report',
      'See the example heading below:',
      '~~~markdown',
      '## 1. Optimized Prompt',
      'This is inside a tilde fence and must remain in report.',
      '~~~',
      '',
      '## 5. Skill Files',
      '````markdown',
      '---',
      'name: 429-resilience-optimizer',
      'description: Fix 429 rate limits.',
      '---',
      '',
      '# Output Format',
      '## 2. Optimized Code',
      '```python',
      'print("nested fence")',
      '```',
      '## 5. Skill Files',
      'Nested heading example inside SKILL.md.',
      '````',
    ].join('\n');

    const result = parseArtifacts(input);

    expect(result.hasArtifacts).toBe(true);
    expect(result.prompt).toBe('');
    expect(result.code).toBe('');
    expect(result.report).toContain('## 1. Optimized Prompt');
    expect(result.report).toContain('must remain in report.');
    expect(result.skill).toContain('## 2. Optimized Code');
    expect(result.skill).toContain('## 5. Skill Files');
    expect(result.skill).toContain('Nested heading example inside SKILL.md.');
  });

  it('does not treat inline heading text in prose as a section boundary', () => {
    const input = [
      'I will provide details under ## 2. Optimized Code shortly.',
      '',
      '## 1. Optimized Prompt',
      'Keep responses brief; see ## 3. 429 Error Reduction Report for impact.',
    ].join('\n');

    const result = parseArtifacts(input);

    expect(result.hasArtifacts).toBe(true);
    expect(result.conversational).toBe('I will provide details under ## 2. Optimized Code shortly.');
    expect(result.prompt).toBe(
      'Keep responses brief; see ## 3. 429 Error Reduction Report for impact.'
    );
    expect(result.code).toBe('');
    expect(result.report).toBe('');
  });

  it('parses sections appearing in any order', () => {
    const input = [
      'Summary preamble.',
      '',
      '## 5. Skill Files',
      'Skill content here.',
      '',
      '## 4. requirements.txt',
      'google-genai',
      '',
      '## 2. Optimized Code',
      'print("ok")',
      '',
      '## 1. Optimized Prompt',
      'Prompt content here.',
      '',
      '## 3. 429 Error Reduction Report',
      'Report content here.',
    ].join('\n');

    const result = parseArtifacts(input);

    expect(result.hasArtifacts).toBe(true);
    expect(result.conversational).toBe('Summary preamble.');
    expect(result.skill).toBe('Skill content here.');
    expect(result.requirements).toBe('google-genai');
    expect(result.code).toBe('print("ok")');
    expect(result.prompt).toBe('Prompt content here.');
    expect(result.report).toBe('Report content here.');
  });

  it('accepts ###, bold, parenthesis numbering, unnumbered, and case-insensitive heading variants', () => {
    const input = [
      'Preamble text.',
      '',
      '### **1) optimized prompt**',
      'Prompt body',
      '',
      '## 2. **Optimized Code**',
      'Code body',
      '',
      '### 429 ERROR REDUCTION REPORT:',
      'Report body',
      '',
      '## `requirements.txt`',
      'google-genai',
      '',
      '### **skill files**',
      'Skill body',
    ].join('\n');

    const result = parseArtifacts(input);

    expect(result.hasArtifacts).toBe(true);
    expect(result.conversational).toBe('Preamble text.');
    expect(result.prompt).toBe('Prompt body');
    expect(result.code).toBe('Code body');
    expect(result.report).toBe('Report body');
    expect(result.requirements).toBe('google-genai');
    expect(result.skill).toBe('Skill body');
  });

  it('handles CRLF (\\r\\n) line endings cleanly', () => {
    const input =
      'Intro line.\r\n\r\n## 1. Optimized Prompt\r\nLine A\r\nLine B\r\n\r\n## 4. requirements.txt\r\ngoogle-genai\r\ntenacity\r\n';

    const result = parseArtifacts(input);

    expect(result.hasArtifacts).toBe(true);
    expect(result.conversational).toBe('Intro line.');
    expect(result.prompt).toBe('Line A\nLine B');
    expect(result.requirements).toBe('google-genai\ntenacity');
  });

  it('sets hasArtifacts to true during partial streaming even when a matched section body is still empty', () => {
    const chunk1 = 'Sure, optimizing now.\n\n## 1. Optimized Prompt';
    const parsed1 = parseArtifacts(chunk1);
    expect(parsed1.hasArtifacts).toBe(true);
    expect(parsed1.conversational).toBe('Sure, optimizing now.');
    expect(parsed1.prompt).toBe('');

    const chunk2 = `${chunk1}\nBe concise.\n\n## 2. Optimized Code\n\`\`\`python\nasync def run():`;
    const parsed2 = parseArtifacts(chunk2);
    expect(parsed2.hasArtifacts).toBe(true);
    expect(parsed2.streamingSection).toBe('code');
    expect(parsed2.prompt).toBe('Be concise.');
    expect(parsed2.code).toBe('```python\nasync def run():');
  });

  it('tracks streamingSection accurately across empty, preamble, and all five artifact sections', () => {
    expect(parseArtifacts('').streamingSection).toBeNull();
    expect(parseArtifacts('   \n\t\r\n  ').streamingSection).toBeNull();

    expect(parseArtifacts('Working on your request...').streamingSection).toBe('preamble');
    expect(parseArtifacts('Intro\n\n## 1. Optimized Prompt\nBe brief.').streamingSection).toBe(
      'prompt'
    );
    expect(
      parseArtifacts('## 1. Optimized Prompt\nP\n## 2. Optimized Code\n```python\npass\n```')
        .streamingSection
    ).toBe('code');
    expect(
      parseArtifacts('## 3. 429 Error Reduction Report ##\nDetails here.').streamingSection
    ).toBe('report');
    expect(parseArtifacts('## 4. requirements.txt\ngoogle-genai').streamingSection).toBe(
      'requirements'
    );
    expect(parseArtifacts('## 5. Skill Files\n```markdown\n# Skill\n```').streamingSection).toBe(
      'skill'
    );

    // Headings inside fenced code blocks must not alter streamingSection
    const fencedHeading = [
      '## 3. 429 Error Reduction Report',
      '```markdown',
      '## 5. Skill Files',
      '```',
    ].join('\n');
    expect(parseArtifacts(fencedHeading).streamingSection).toBe('report');
  });

  it('matches headings in linear time without ReDoS on pathological trailing whitespace', () => {
    const adversarialLine = `## a${' '.repeat(50_000)}!`;
    const start = performance.now();
    const result = parseArtifacts(adversarialLine);
    const elapsedMs = performance.now() - start;

    expect(result.hasArtifacts).toBe(false);
    expect(result.streamingSection).toBe('preamble');
    expect(elapsedMs).toBeLessThan(50);
  });
});
