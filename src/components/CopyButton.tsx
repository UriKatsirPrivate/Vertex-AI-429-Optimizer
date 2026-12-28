import { useState, useRef, useEffect } from 'react';
import { Copy, Check, AlertCircle } from 'lucide-react';

export interface CopyButtonProps {
  text: string;
  mode?: 'code' | 'raw';
  label?: string;
  className?: string;
}

function extractCopyText(text: string, mode: 'code' | 'raw'): string {
  if (mode === 'raw') {
    return text.trim();
  }

  const fenceRegex = /```[^\r\n]*\r?\n([\s\S]*?)```/g;
  const blocks: string[] = [];
  let match: RegExpExecArray | null;

  while ((match = fenceRegex.exec(text)) !== null) {
    const content = match[1].trim();
    if (content) {
      blocks.push(content);
    }
  }

  return blocks.length > 0 ? blocks.join('\n\n') : text.trim();
}

export function CopyButton({
  text,
  mode = 'raw',
  label = 'Copy to Clipboard',
  className = '',
}: CopyButtonProps) {
  const [status, setStatus] = useState<'idle' | 'copied' | 'error'>('idle');
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
      }
    };
  }, []);

  const handleCopy = async () => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }

    const textToCopy = extractCopyText(text, mode);

    try {
      await navigator.clipboard.writeText(textToCopy);
      setStatus('copied');
    } catch {
      setStatus('error');
    }

    timerRef.current = setTimeout(() => {
      setStatus('idle');
      timerRef.current = null;
    }, 2000);
  };

  return (
    <button
      type="button"
      onClick={handleCopy}
      className={`inline-flex items-center gap-2 px-3 py-1.5 bg-gray-800 hover:bg-gray-700 text-gray-200 rounded-md transition-colors text-xs font-medium cursor-pointer ${className}`}
    >
      {status === 'copied' ? (
        <>
          <Check className="w-3.5 h-3.5 text-green-500" aria-hidden="true" />
          Copied!
        </>
      ) : status === 'error' ? (
        <>
          <AlertCircle className="w-3.5 h-3.5 text-red-400" aria-hidden="true" />
          Copy failed
        </>
      ) : (
        <>
          <Copy className="w-3.5 h-3.5" aria-hidden="true" />
          {label}
        </>
      )}
    </button>
  );
}
