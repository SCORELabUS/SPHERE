import { useId } from 'react';

interface EditorPreferenceSwitchProps {
  label: string;
  description: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}

export default function EditorPreferenceSwitch({
  label, description, checked, disabled, onChange,
}: EditorPreferenceSwitchProps) {
  const id = useId();
  return (
    <label className={`flex items-center justify-between gap-3 rounded-md px-3 py-2.5 ${disabled ? 'opacity-50' : 'cursor-pointer hover:bg-white/5'}`}>
      <span>
        <span id={id} className="block text-xs font-medium text-white/90">{label}</span>
        <span id={`${id}-description`} className="mt-0.5 block text-[11px] leading-snug text-white/65">{description}</span>
      </span>
      <span className="relative shrink-0">
        <input
          type="checkbox"
          role="switch"
          className="peer sr-only"
          aria-labelledby={id}
          aria-describedby={`${id}-description`}
          checked={checked}
          disabled={disabled}
          onChange={event => onChange(event.target.checked)}
        />
        <span aria-hidden="true" className="block h-[22px] w-10 rounded-full bg-white/25 transition-colors peer-checked:bg-tp-primary peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-white" />
        <span aria-hidden="true" className="absolute left-[3px] top-[3px] size-4 rounded-full bg-white transition-transform peer-checked:translate-x-[18px]" />
      </span>
    </label>
  );
}
