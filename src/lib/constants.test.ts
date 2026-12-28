import { describe, expect, it } from 'vitest';
import {
  AVAILABLE_MODELS,
  DEFAULT_MODEL,
  FALLBACK_MODEL,
  MAX_TEXT_CHARS,
  PROMPT_TIPS_MD,
  WARN_TEXT_CHARS,
  formatInitialRequestMessage,
  generateIntegrationGuide,
  getCharCountClass,
  systemInstruction,
} from './constants';
import { Artifacts } from '../types';

const makeArtifacts = (overrides: Partial<Artifacts> = {}): Artifacts => ({
  prompt: '',
  code: '',
  report: '',
  requirements: '',
  skill: '',
  ...overrides,
});

describe('constants and generateIntegrationGuide', () => {
  it('exports the expected pinned Vertex AI model constants', () => {
    expect(DEFAULT_MODEL).toBe('gemini-helium');
    expect(FALLBACK_MODEL).toBe('gemini-4-hydrogen');
    expect(AVAILABLE_MODELS).toEqual(['gemini-helium', 'gemini-4-hydrogen']);
  });

  it('uses real newlines in default requirements rather than literal \\n escapes', () => {
    const guide = generateIntegrationGuide(null);

    expect(guide).toContain('google-genai\ntenacity\nnest-asyncio');
    expect(guide).not.toContain('google-genai\\ntenacity\\nnest-asyncio');
  });

  it('configures Vertex AI ADC instead of GEMINI_API_KEY / GEMINI_FALLBACK_API_KEY', () => {
    const guide = generateIntegrationGuide(null);

    expect(guide).toContain('gcloud auth application-default login');
    expect(guide).toContain('GOOGLE_CLOUD_PROJECT');
    expect(guide).toContain('GOOGLE_CLOUD_LOCATION="global"');
    expect(guide).not.toContain('GEMINI_API_KEY');
    expect(guide).not.toContain('GEMINI_FALLBACK_API_KEY');
  });

  it('does not include unused BackgroundTasks import in FastAPI template', () => {
    const guide = generateIntegrationGuide(null);

    expect(guide).toContain('from fastapi import FastAPI, HTTPException');
    expect(guide).not.toContain('BackgroundTasks');
  });

  it('generates a synchronous FastAPI handler for sync entrypoints to avoid blocking the event loop', () => {
    const guide = generateIntegrationGuide(
      makeArtifacts({
        code: [
          '```python',
          'def analyze_policy(query: str) -> str:',
          '    return query',
          '```',
        ].join('\n'),
      })
    );

    expect(guide).toContain('from gemini_optimizer import analyze_policy');
    expect(guide).toContain('@app.post("/api/v1/analyze")\ndef analyze_endpoint(request: AnalyzeRequest):');
    expect(guide).not.toContain('async def analyze_endpoint');
    expect(guide).toContain('result = analyze_policy(');
    expect(guide).not.toContain('await analyze_policy(');
    expect(guide).toContain('ThreadPoolExecutor');
  });

  it('generates an async FastAPI handler with await for async entrypoints', () => {
    const guide = generateIntegrationGuide(
      makeArtifacts({
        code: [
          '```python',
          'async def generate_answer(query: str) -> str:',
          '    return query',
          '```',
        ].join('\n'),
      })
    );

    expect(guide).toContain('from gemini_optimizer import generate_answer');
    expect(guide).toContain(
      '@app.post("/api/v1/analyze")\nasync def analyze_endpoint(request: AnalyzeRequest):'
    );
    expect(guide).toContain('result = await generate_answer(');
    expect(guide).toContain('asyncio.gather');
  });

  it('ignores markdown prose, class __init__ methods, private helpers, and non-entrypoint helpers', () => {
    const guide = generateIntegrationGuide(
      makeArtifacts({
        code: [
          'This replaces the legacy `def legacy_prose_func():` implementation.',
          '',
          '```python',
          'class PolicyClient:',
          '    def __init__(self, project: str):',
          '        self.project = project',
          '',
          '    def analyze_internal(self, query: str):',
          '        pass',
          '',
          'def _private_helper():',
          '    pass',
          '',
          'def get_client(location: str):',
          '    pass',
          '',
          'def is_rate_limit(exc: Exception) -> bool:',
          '    return True',
          '',
          'def create_cache(client, content: str):',
          '    return None',
          '',
          'async def analyze_document_resilient(query: str) -> str:',
          '    return query',
          '',
          'async def main():',
          '    await analyze_document_resilient("hi")',
          '```',
        ].join('\n'),
      })
    );

    expect(guide).toContain('from gemini_optimizer import analyze_document_resilient');
    expect(guide).toContain('async def analyze_endpoint');
    expect(guide).toContain('result = await analyze_document_resilient(');
  });

  it('falls back to first public top-level def if only helper defs exist, and to default if none exist', () => {
    const onlyMain = generateIntegrationGuide(
      makeArtifacts({
        code: 'def main():\n    pass\n',
      })
    );
    expect(onlyMain).toContain('from gemini_optimizer import main');
    expect(onlyMain).toContain('\ndef analyze_endpoint(');

    const onlyPrivateAndClass = generateIntegrationGuide(
      makeArtifacts({
        code: [
          'class Wrapper:',
          '    def __init__(self):',
          '        pass',
          'def _only_private():',
          '    pass',
        ].join('\n'),
      })
    );
    expect(onlyPrivateAndClass).toContain('from gemini_optimizer import analyze_document_with_resilience');
    expect(onlyPrivateAndClass).toContain('async def analyze_endpoint(');
  });

  it('keeps required SDK patterns, model pins, 7 aligned report strategies, and accurate caching threshold guidance', () => {
    expect(systemInstruction).toContain('gemini-helium');
    expect(systemInstruction).toContain('gemini-4-hydrogen');
    expect(systemInstruction).toContain('types.CreateCachedContentConfig');
    expect(systemInstruction).toContain('client.aio.models.generate_content');
    expect(systemInstruction).toContain('types.Part(text=...)');
    expect(systemInstruction).toContain('types.Content(role="user", parts=[...])');

    expect(systemInstruction).not.toContain('uploaded context files');

    // All 7 strategies aligned in the report section
    const reportSection = systemInstruction.slice(
      systemInstruction.indexOf('## 3. 429 Error Reduction Report')
    );
    expect(reportSection).toContain('Smart Retries');
    expect(reportSection).toContain('Global Model Routing & Regional Failover');
    expect(reportSection).toContain('Model Fallback');
    expect(reportSection).toContain('Context Caching');
    expect(reportSection).toContain('Prompt Hygiene');
    expect(reportSection).toContain('Traffic Shaping');
    expect(reportSection).toContain('Async Execution');

    // Softened model-dependent caching minimum
    expect(PROMPT_TIPS_MD).toMatch(/model-dependent/i);
    expect(PROMPT_TIPS_MD).not.toContain('requires a minimum of 1,024 tokens');
    expect(systemInstruction).toMatch(/model-dependent/i);
    expect(systemInstruction).not.toContain('requires a minimum of 1024 tokens');
  });

  it('strips fenced requirements.txt blocks (backticks and tildes) in the integration guide', () => {
    const backtickGuide = generateIntegrationGuide(
      makeArtifacts({
        requirements: '```text\ngoogle-genai>=1.0.0\ntenacity>=9.0.0\n```',
      })
    );
    expect(backtickGuide).toContain('```text\ngoogle-genai>=1.0.0\ntenacity>=9.0.0\n```');
    expect(backtickGuide).not.toContain('```text\n```text');

    const tildeGuide = generateIntegrationGuide(
      makeArtifacts({
        requirements: '~~~text\ngoogle-genai\n~~~',
      })
    );
    expect(tildeGuide).toContain('```text\ngoogle-genai\n```');
    expect(tildeGuide).not.toContain('~~~text');
  });

  it('extracts entrypoints from unclosed streaming, tilde, and unlabeled fences, and ignores non-python-only fences', () => {
    const unclosedStreaming = generateIntegrationGuide(
      makeArtifacts({
        code: 'Here is your code:\n```python\nasync def process_streaming_doc(query: str):\n    return query',
      })
    );
    expect(unclosedStreaming).toContain('from gemini_optimizer import process_streaming_doc');
    expect(unclosedStreaming).toContain('async def analyze_endpoint');

    const tildePython = generateIntegrationGuide(
      makeArtifacts({
        code: '~~~py\ndef analyze_tilde(query: str):\n    return query\n~~~',
      })
    );
    expect(tildePython).toContain('from gemini_optimizer import analyze_tilde');
    expect(tildePython).toContain('\ndef analyze_endpoint(');

    const unlabeledFence = generateIntegrationGuide(
      makeArtifacts({
        code: '```\nasync def query_unlabeled(query: str):\n    return query\n```',
      })
    );
    expect(unlabeledFence).toContain('from gemini_optimizer import query_unlabeled');
    expect(unlabeledFence).toContain('async def analyze_endpoint');

    const nonPythonOnly = generateIntegrationGuide(
      makeArtifacts({
        code: '```bash\necho "def not_python():"\n```',
      })
    );
    expect(nonPythonOnly).toContain('from gemini_optimizer import analyze_document_with_resilience');
    expect(nonPythonOnly).toContain('async def analyze_endpoint');
  });

  it('exports input character limits, getCharCountClass, and formatInitialRequestMessage', () => {
    expect(MAX_TEXT_CHARS).toBe(100_000);
    expect(WARN_TEXT_CHARS).toBe(80_000);
    expect(getCharCountClass(0)).toBe('text-gray-500');
    expect(getCharCountClass(WARN_TEXT_CHARS)).toBe('text-gray-500');
    expect(getCharCountClass(WARN_TEXT_CHARS + 1)).toBe('text-amber-400');
    expect(getCharCountClass(MAX_TEXT_CHARS)).toBe('text-amber-400');
    expect(getCharCountClass(MAX_TEXT_CHARS + 1)).toBe('text-red-400 font-medium');

    const enabledMsg = formatInitialRequestMessage('Summarize docs', 'print(1)', true, true);
    expect(enabledMsg).toContain('User Prompt:\nSummarize docs');
    expect(enabledMsg).toContain('Sample Code:\nprint(1)');
    expect(enabledMsg).toContain('- Model Fallback: ENABLED');
    expect(enabledMsg).toContain('- Regional Routing: ENABLED');

    const disabledMsg = formatInitialRequestMessage('', '', false, false);
    expect(disabledMsg).toContain('User Prompt:\nNone provided.');
    expect(disabledMsg).toContain('Sample Code:\nNone provided.');
    expect(disabledMsg).toContain('- Model Fallback: DISABLED');
    expect(disabledMsg).toContain('- Regional Routing: DISABLED');
  });
});
