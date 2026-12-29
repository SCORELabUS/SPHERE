import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { matchingModels, type CatalogModel } from '../../ai-models/utils/ai-models';

const MAX_SHOWN = 200;

interface Props {
  id: string;
  value: string;
  onChange: (value: string) => void;
  /** The provider's models; without any, this is a plain text box. */
  options: readonly CatalogModel[];
  placeholder: string;
  hint: ReactNode;
  /** Marks the models that do not call tools, for a feature that needs them. */
  needsTools?: boolean;
}

/** The model to use: typed, or picked from the provider's as it is typed. */
export default function AiModelField({ id, value, onChange, options, placeholder, hint, needsTools }: Props) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  // The whole list shows until something is typed, whatever model is already there.
  const [typing, setTyping] = useState(false);
  const listRef = useRef<HTMLUListElement>(null);
  const matches = matchingModels(options, typing ? value : '').slice(0, MAX_SHOWN);
  const showList = open && matches.length > 0;

  useEffect(() => {
    if (active >= 0) listRef.current?.children[active]?.scrollIntoView?.({ block: 'nearest' });
  }, [active]);

  const close = () => {
    setOpen(false);
    setActive(-1);
    setTyping(false);
  };
  const pick = (id: string) => {
    onChange(id);
    close();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (matches.length === 0) return;
      event.preventDefault();
      setOpen(true);
      setActive(current => {
        const next = event.key === 'ArrowDown' ? current + 1 : current - 1;
        return (next + matches.length) % matches.length;
      });
    } else if (event.key === 'Enter' && showList && active >= 0) {
      event.preventDefault();
      pick(matches[active].id);
    } else if (event.key === 'Escape' && showList) {
      event.stopPropagation();
      close();
    }
  };

  return (
    <div className="relative">
      <label htmlFor={id} className="mb-1.5 block text-xs font-medium text-tp-steel">
        Model
      </label>
      <input
        id={id}
        type="text"
        role="combobox"
        aria-expanded={showList}
        aria-controls={`${id}-options`}
        aria-autocomplete="list"
        aria-activedescendant={showList && active >= 0 ? `${id}-option-${active}` : undefined}
        autoComplete="off"
        spellCheck={false}
        value={value}
        onChange={event => {
          onChange(event.target.value);
          setOpen(true);
          setTyping(true);
          setActive(-1);
        }}
        onFocus={() => setOpen(true)}
        onClick={() => setOpen(true)}
        // Options take the click before the focus leaves (they prevent it on mouse down).
        onBlur={close}
        onKeyDown={onKeyDown}
        placeholder={placeholder}
        className="h-11 w-full rounded-md border border-tp-input-border bg-tp-input-bg px-3.5 text-sm text-tp-ink outline-none transition-colors focus:border-tp-primary focus:ring-1 focus:ring-tp-primary/20"
      />
      {showList && (
        <ul
          ref={listRef}
          id={`${id}-options`}
          role="listbox"
          aria-label="Models of the provider"
          className="absolute left-0 right-0 z-20 mt-1 max-h-60 overflow-y-auto rounded-md border border-tp-hairline bg-tp-canvas p-1 shadow-elevation-3"
        >
          {matches.map((option, index) => (
            <li
              key={option.id}
              id={`${id}-option-${index}`}
              role="option"
              aria-selected={option.id === value}
              onMouseDown={event => event.preventDefault()}
              onClick={() => pick(option.id)}
              className={`flex cursor-pointer items-center justify-between gap-3 rounded px-2.5 py-1.5 text-sm text-tp-ink hover:bg-tp-surface ${
                index === active ? 'bg-tp-surface' : ''
              } ${option.id === value ? 'font-medium' : ''}`}
            >
              <span className="min-w-0 truncate">
                {option.id}
                {option.name && <span className="ml-2 text-xs text-tp-steel">{option.name}</span>}
              </span>
              {needsTools && option.tools === false && (
                <span className="shrink-0 text-[11px] text-tp-steel">
                  No tools
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {hint && <div className="mt-1.5 text-xs text-tp-steel">{hint}</div>}
    </div>
  );
}
