import { useState, type KeyboardEvent } from 'react';
import type { OrgSection } from '../tabs';

export interface SectionTabItem {
  id: OrgSection;
  label: string;
  /** Shown next to the label when the section counts something. */
  count?: number;
}

interface Props {
  /** Names the group for assistive technology, e.g. "People". */
  label: string;
  panelId: string;
  sections: SectionTabItem[];
  active: OrgSection;
  onSelect: (section: OrgSection) => void;
}

/**
 * The sections of a tab that groups several (People, Pricings), as underlined
 * tabs above the section shown, so the main tab bar stays short. Tighter on a
 * phone, where People's three sections have to fit across.
 */
export default function SectionTabs({ label, panelId, sections, active, onSelect }: Props) {
  const [focused, setFocused] = useState<OrgSection | null>(null);
  const tabStop = sections.some(section => section.id === focused) ? focused : active;

  function moveFocus(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const last = sections.length - 1;
    let next: number;
    switch (event.key) {
      case 'ArrowLeft': next = index === 0 ? last : index - 1; break;
      case 'ArrowRight': next = index === last ? 0 : index + 1; break;
      case 'Home': next = 0; break;
      case 'End': next = last; break;
      default: return;
    }
    event.preventDefault();
    event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
  }

  return (
    <div
      role="tablist"
      aria-label={`${label} sections`}
      onBlur={event => {
        if (!event.currentTarget.contains(event.relatedTarget)) setFocused(null);
      }}
      className="mb-5 flex gap-0.5 overflow-x-auto sm:gap-1 border-b border-tp-hairline [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
    >
      {sections.map((section, index) => {
        const selected = section.id === active;
        return (
          <button
            key={section.id}
            type="button"
            role="tab"
            id={`${panelId}-${section.id}`}
            aria-selected={selected}
            aria-controls={panelId}
            data-section={section.id}
            tabIndex={tabStop === section.id ? 0 : -1}
            onFocus={() => setFocused(section.id)}
            onKeyDown={event => moveFocus(event, index)}
            onClick={() => onSelect(section.id)}
            className={`-mb-px flex cursor-pointer items-center gap-1.5 whitespace-nowrap border-b-2 px-2.5 py-2 text-sm font-medium transition-colors sm:px-3 ${
              selected
                ? 'border-tp-primary text-tp-primary'
                : 'border-transparent text-tp-steel hover:border-tp-hairline-strong hover:text-tp-ink'
            }`}
          >
            {section.label}
            {section.count !== undefined && (
              <span
                className={`rounded-full px-1.5 py-px font-mono text-[11px] leading-4 ${
                  selected ? 'bg-tp-primary/10 text-tp-primary' : 'bg-tp-surface text-tp-steel'
                }`}
              >
                {section.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
