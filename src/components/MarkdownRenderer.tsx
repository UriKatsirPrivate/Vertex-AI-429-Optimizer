import React from 'react';
import Markdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { PrismLight as SyntaxHighlighter } from 'react-syntax-highlighter';
import { vscDarkPlus } from 'react-syntax-highlighter/dist/esm/styles/prism';
import python from 'react-syntax-highlighter/dist/esm/languages/prism/python';
import bash from 'react-syntax-highlighter/dist/esm/languages/prism/bash';
import markdown from 'react-syntax-highlighter/dist/esm/languages/prism/markdown';
import yaml from 'react-syntax-highlighter/dist/esm/languages/prism/yaml';
import json from 'react-syntax-highlighter/dist/esm/languages/prism/json';
import { CopyButton } from './CopyButton';

SyntaxHighlighter.registerLanguage('python', python);
SyntaxHighlighter.registerLanguage('bash', bash);
SyntaxHighlighter.registerLanguage('markdown', markdown);
SyntaxHighlighter.registerLanguage('yaml', yaml);
SyntaxHighlighter.registerLanguage('json', json);

SyntaxHighlighter.alias('python', ['py']);
SyntaxHighlighter.alias('bash', ['sh', 'shell']);
SyntaxHighlighter.alias('markdown', ['md']);
SyntaxHighlighter.alias('yaml', ['yml']);

const REMARK_PLUGINS = [remarkGfm];

const LINE_NUMBER_STYLE: React.CSSProperties = {
  minWidth: '3em',
  paddingRight: '1em',
  color: '#6e7681',
  textAlign: 'right',
};

const CUSTOM_CODE_STYLE: React.CSSProperties = {
  margin: 0,
  background: 'transparent',
  padding: '1rem',
  fontSize: '0.875rem',
};

function CodeBlockHeader({
  language,
  code,
}: {
  language: string;
  code: string;
}) {
  return (
    <div className="bg-[#161616] border-b border-gray-800 px-3 py-1.5 flex items-center justify-between gap-2">
      <span className="text-[11px] font-mono uppercase tracking-wider text-gray-400 select-none">
        {language}
      </span>
      <CopyButton
        text={code}
        mode="raw"
        label="Copy"
        className="gap-1.5! px-2! py-1! text-[11px]! bg-gray-800/80! hover:bg-gray-700! text-gray-300!"
      />
    </div>
  );
}

const MARKDOWN_COMPONENTS: Components = {
  pre({ children }) {
    return (
      <div className="not-prose my-4 rounded-lg border border-gray-800 bg-[#1a1a1a] overflow-hidden">
        {children}
      </div>
    );
  },
  code({ className, children }) {
    const match = /language-([^\s]+)/.exec(className || '');
    const codeText = String(children ?? '');

    if (match) {
      const language = match[1].toLowerCase();
      const cleanCode = codeText.replace(/\n$/, '');

      return (
        <>
          <CodeBlockHeader language={language} code={cleanCode} />
          <SyntaxHighlighter
            style={vscDarkPlus}
            language={language}
            PreTag="div"
            showLineNumbers
            lineNumberStyle={LINE_NUMBER_STYLE}
            customStyle={CUSTOM_CODE_STYLE}
          >
            {cleanCode}
          </SyntaxHighlighter>
        </>
      );
    }

    if (codeText.includes('\n')) {
      const cleanCode = codeText.replace(/\n$/, '');

      return (
        <>
          <CodeBlockHeader language="text" code={cleanCode} />
          <pre className="m-0 p-4 overflow-x-auto bg-transparent">
            <code
              className={
                className
                  ? `${className} block font-mono text-sm text-gray-200 whitespace-pre`
                  : 'block font-mono text-sm text-gray-200 whitespace-pre'
              }
            >
              {cleanCode}
            </code>
          </pre>
        </>
      );
    }

    return <code className={className}>{children}</code>;
  },
};

export interface MarkdownRendererProps {
  content: string;
  className?: string;
}

export const MarkdownRenderer = React.memo(function MarkdownRenderer({
  content,
  className,
}: MarkdownRendererProps) {
  const rendered = (
    <Markdown remarkPlugins={REMARK_PLUGINS} components={MARKDOWN_COMPONENTS}>
      {content}
    </Markdown>
  );

  if (className) {
    return <div className={className}>{rendered}</div>;
  }

  return rendered;
});
