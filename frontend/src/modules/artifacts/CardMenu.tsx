import { useState, useRef, useEffect } from 'react';
import { IoMdAddCircleOutline } from 'react-icons/io';
import { FiTag } from 'react-icons/fi';
export interface MenuItem {
  label: string;
  icon?: 'trash' | 'link' | 'plus' | 'tag';
  onClick: (e: React.MouseEvent) => void;
  variant?: 'danger' | 'default';
}

export default function CardMenu({ name, menuItems }: { name: string; menuItems: MenuItem[] }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const handleClick = (e: MouseEvent | TouchEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setMenuOpen(false);
    };
    document.addEventListener('mousedown', handleClick);
    return () => document.removeEventListener('mousedown', handleClick);
  }, [menuOpen]);

  return (
    <div
      ref={menuRef}
      className="relative"
      onClick={e => e.stopPropagation()}
      onKeyDown={e => {
        if (e.key === 'Escape') {
          setMenuOpen(false);
          menuRef.current?.querySelector('button')?.focus();
        }
      }}
      onBlur={e => {
        if (!e.currentTarget.contains(e.relatedTarget)) setMenuOpen(false);
      }}
    >
      <button
        type="button"
        aria-label={'Actions for ' + name}
        aria-expanded={menuOpen}
        onClick={() => setMenuOpen(!menuOpen)}
        className="flex size-6 cursor-pointer items-center justify-center rounded text-tp-muted opacity-0 transition-all hover:bg-tp-surface hover:text-tp-ink group-hover:opacity-100 group-focus-within:opacity-100 aria-expanded:opacity-100 [@media(hover:none)]:opacity-100"
      >
        <svg
          className="h-4 w-4"
          fill="none"
          viewBox="0 0 24 24"
          stroke="currentColor"
          strokeWidth={1.5}
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            d="M12 6.75a.75.75 0 110-1.5.75.75 0 010 1.5zM12 12.75a.75.75 0 110-1.5.75.75 0 010 1.5zM12 18.75a.75.75 0 110-1.5.75.75 0 010 1.5z"
          />
        </svg>
      </button>
      {menuOpen && (
        <div className="absolute right-0 top-full z-10 mt-1 w-47 rounded-lg border border-tp-hairline bg-tp-canvas py-1 shadow-elevation-4">
          {menuItems.map((item, idx) => (
            <button
              key={idx}
              type="button"
              onClick={e => {
                item.onClick(e);
                setMenuOpen(false);
              }}
              className={`flex w-full cursor-pointer items-center gap-2 px-3 py-1.5 text-left text-xs transition-colors ${
                item.variant === 'danger'
                  ? 'text-red-600 hover:bg-red-50'
                  : 'text-tp-ink hover:bg-tp-surface'
              }`}
            >
              {item.icon === 'trash' && (
                <svg
                  className="h-3.5 w-3.5"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                  strokeWidth={1.5}
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M14.74 9l-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 01-2.244 2.077H8.084a2.25 2.25 0 01-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 00-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 013.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 00-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 00-7.5 0"
                  />
                </svg>
              )}
              {item.icon === 'link' && (
                <svg
                  className="h-3.5 w-3.5"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                  strokeWidth={1.5}
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M13.19 8.688a4.5 4.5 0 011.242 7.244l-4.5 4.5a4.5 4.5 0 01-6.364-6.364l1.757-1.757m9.86-4.18a4.5 4.5 0 00-1.242-7.244l-4.5-4.5a4.5 4.5 0 00-6.364 6.364L4.34 8.374"
                  />
                </svg>
              )}
              {item.icon === 'plus' && <IoMdAddCircleOutline fill="currentColor" />}
              {item.icon === 'tag' && <FiTag />}
              {item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
