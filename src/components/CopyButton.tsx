import { useState, useRef, useEffect } from 'react';
import { Copy, Check, AlertCircle } from 'lucide-react';
import { extractPrimaryCode } from '../lib/diff';

export interface CopyButtonProps {
  text: string;
  mode?: 'code' | 'raw';
  label?: string;
  className?: string;
}

export function CopyButton({
  text,
  mode = 'raw',
  label = 'Copy to Clipboard',
  className = '',
}: CopyButtonProps) {
  const [status, setStatus] = useState<'idle' | 'copied' | 'error'>('idle');
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, []);

  const handleCopy = async () => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }

    const textToCopy = mode === 'code' ? extractPrimaryCode(text) : text.trim();

    let nextStatus: 'copied' | 'error' = 'copied';
    try {
      await navigator.clipboard.writeText(textToCopy);
    } catch {
      nextStatus = 'error';
    }

    if (!isMountedRef.current) {
      return;
    }

    setStatus(nextStatus);
    timerRef.current = setTimeout(() => {
      if (!isMountedRef.current) return;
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
