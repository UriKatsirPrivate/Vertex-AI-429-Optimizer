import type React from 'react';

export interface ToggleSwitchProps {
  label: string;
  description?: string;
  checked: boolean;
  onChange: (event: React.ChangeEvent<HTMLInputElement>) => void;
  disabled?: boolean;
  id?: string;
  className?: string;
  labelClassName?: string;
}

export function ToggleSwitch({
  label,
  description,
  checked,
  onChange,
  disabled = false,
  id,
  className = '',
  labelClassName = 'text-sm text-gray-300',
}: ToggleSwitchProps) {
  return (
    <label
      className={`inline-flex ${
        description ? 'items-start gap-3' : 'items-center gap-2'
      } justify-between cursor-pointer select-none ${
        disabled ? 'opacity-50 cursor-not-allowed' : ''
      } ${className}`}
    >
      <span className="flex flex-col gap-0.5 min-w-0">
        <span className={labelClassName}>{label}</span>
        {description && (
          <span className="text-[11px] text-gray-400 leading-snug">
            {description}
          </span>
        )}
      </span>
      <span
        className={`relative inline-flex items-center shrink-0 ${
          description ? 'mt-0.5' : ''
        }`}
      >
        <input
          id={id}
          type="checkbox"
          role="switch"
          checked={checked}
          onChange={onChange}
          disabled={disabled}
          className="sr-only peer"
          {...({ switch: '' } as Record<string, string>)}
        />
        <span
          aria-hidden="true"
          className="relative block w-8 h-4 rounded-full bg-gray-600 peer-checked:bg-blue-600 transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-blue-500 peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-[#171717] after:content-[''] after:absolute after:top-0.5 after:left-0.5 after:w-3 after:h-3 after:rounded-full after:bg-white after:transition-transform peer-checked:after:translate-x-4"
        />
      </span>
    </label>
  );
}
