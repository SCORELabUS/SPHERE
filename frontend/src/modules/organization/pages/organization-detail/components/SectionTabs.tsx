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
  sections: SectionTabItem[];
  active: OrgSection;
  onSelect: (section: OrgSection) => void;
}

/**
 * The sections of a tab that groups several (People, Pricings), as underlined
 * tabs above the section shown, so the main tab bar stays short. Tighter on a
 * phone, where People's three sections have to fit across.
 */
export default function SectionTabs({ label, sections, active, onSelect }: Props) {
  return (
    <div
      role="tablist"
      aria-label={`${label} sections`}
      className="mb-5 flex gap-0.5 overflow-x-auto sm:gap-1 border-b border-tp-hairline [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
    >
      {sections.map(section => {
        const selected = section.id === active;
        return (
          <button
            key={section.id}
            type="button"
            role="tab"
            aria-selected={selected}
            data-section={section.id}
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
