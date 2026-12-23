import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { LuBuilding, LuChevronDown, LuMenu, LuPlus } from 'react-icons/lu';
import { FaFileInvoiceDollar, FaFolder } from 'react-icons/fa';
import { useAuth } from '../../../auth/hooks/useAuth';
import { useBetaFeature } from '../../../beta/hooks/useBetaFeatures';
import CommandPalette from '../../../core/components/command-palette';
import NotificationBell from '../../../notification/components/notification-bell';
import { mainNavigation } from '../navigation';
import UserMenu from './user-menu';
import MobileNav from './mobile-nav';

const createItems = [
  { label: 'Pricing', to: '/pricings/new', Icon: FaFileInvoiceDollar },
  { label: 'Collection', to: '/collections/new', Icon: FaFolder },
  { label: 'Organization', to: '/orgs/new', Icon: LuBuilding },
];

export default function AppHeader({ landing = false }: { landing?: boolean }) {
  const { authUser } = useAuth();
  const terms = useBetaFeature('consumption-terms');
  const items = mainNavigation(authUser.isAuthenticated, terms);
  const [open, setOpen] = useState<string | null>(null);
  const [mobile, setMobile] = useState(false);
  const [compact, setCompact] = useState(false);
  const header = useRef<HTMLElement>(null);
  const hovered = useRef<string | null>(null);
  const toggle = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!landing) return;
    const update = () => setCompact(window.scrollY > 60);
    update();
    window.addEventListener('scroll', update, { passive: true });
    return () => window.removeEventListener('scroll', update);
  }, [landing]);

  useEffect(() => {
    if (!open && !mobile) return;
    function close(event: KeyboardEvent) {
      if (event.key !== 'Escape') return;
      if (mobile) {
        setMobile(false);
        toggle.current?.focus();
      } else {
        header.current
          ?.querySelector<HTMLButtonElement>('[aria-expanded=true][data-navigation]')
          ?.focus();
        setOpen(null);
      }
    }
    function outside(event: Event) {
      if (!header.current?.contains(event.target as Node)) setOpen(null);
    }
    document.addEventListener('keydown', close);
    document.addEventListener('pointerdown', outside);
    document.addEventListener('focusin', outside);
    return () => {
      document.removeEventListener('keydown', close);
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('focusin', outside);
    };
  }, [open, mobile]);

  const navStyle =
    'app-nav-link inline-flex items-center gap-1 rounded-md px-3 py-2 text-sm text-tp-slate hover:bg-tp-surface hover:text-tp-ink';
  const dropdown = (
    label: string,
    children: { label: string; to: string; Icon?: typeof LuPlus }[],
    create = false
  ) => (
    <div
      className="relative"
      key={label}
      onPointerEnter={e => {
        if (e.pointerType === 'mouse') {
          hovered.current = label;
          setOpen(label);
        }
      }}
      onPointerLeave={e => {
        hovered.current = null;
        if (e.pointerType === 'mouse' && !e.currentTarget.querySelector(':focus-visible'))
          setOpen(null);
      }}
      onBlur={e => {
        if (!e.currentTarget.contains(e.relatedTarget))
          setOpen(prev => (prev === label ? null : prev));
      }}
    >
      <button
        type="button"
        data-navigation
        aria-expanded={open === label}
        onClick={() => {
          setOpen(open === label && hovered.current !== label ? null : label);
          hovered.current = null;
        }}
        className={
          create
            ? 'flex cursor-pointer items-center gap-1.5 rounded-md bg-tp-primary px-3 py-1.5 text-sm font-medium text-tp-on-primary hover:bg-tp-primary-deep'
            : navStyle + ' cursor-pointer'
        }
      >
        {create && <LuPlus aria-hidden />}
        {label}
        <LuChevronDown
          aria-hidden
          className={open === label ? 'rotate-180 transition-transform' : 'transition-transform'}
        />
      </button>
      {open === label && (
        <div className={`absolute top-full z-50 min-w-50 pt-1 ${create ? 'right-0' : 'left-0'}`}>
          <div className="rounded-lg border border-tp-hairline bg-tp-canvas py-1 shadow-elevation-4">
            {children.map(({ label: child, to, Icon }) => (
              <Link
                key={to}
                to={to}
                onClick={() => setOpen(null)}
                className="flex items-center gap-2.5 px-3 py-2 text-sm text-tp-slate hover:bg-tp-surface hover:text-tp-ink"
              >
                {Icon && <Icon aria-hidden />}
                {child}
              </Link>
            ))}
          </div>
        </div>
      )}
    </div>
  );

  return (
    <>
      <header
        ref={header}
        className={`sticky top-0 z-40 border-b border-tp-hairline bg-tp-canvas/90 backdrop-blur-xl ${landing ? 'sp-mast' : ''}`}
        data-hero={landing && !compact}
      >
        <div className="app-row mx-auto flex h-14 w-full max-w-7xl items-center justify-between px-4 md:px-6">
          <Link
            to="/"
            aria-label="SPHERE home"
            className="app-logo inline-flex items-center text-sm font-semibold tracking-[0.22em] text-tp-ink hover:text-tp-primary"
          >
            {landing && <span aria-hidden />}SPHERE
          </Link>
          <nav aria-label="Main" className="hidden items-center gap-1 min-[960px]:flex">
            {items.map(item =>
              'children' in item ? (
                dropdown(item.label, item.children)
              ) : (
                <Link
                  key={item.to}
                  className={navStyle}
                  to={item.to}
                  onPointerEnter={() => setOpen(null)}
                >
                  {item.label}
                </Link>
              )
            )}
          </nav>
          <div className="flex items-center gap-3">
            {authUser.isAuthenticated ? (
              <div className="hidden items-center gap-3 min-[960px]:flex">
                {dropdown('New', createItems, true)}
                <CommandPalette />
                <NotificationBell />
                <UserMenu />
              </div>
            ) : (
              <>
                <Link
                  className="app-login hidden px-2 text-sm font-medium text-tp-ink hover:text-tp-primary-deep sm:block"
                  to="/authentication"
                >
                  Log in
                </Link>
                <Link
                  className="app-register rounded-md bg-tp-primary-deep px-4 py-2 text-sm font-medium text-white hover:bg-tp-ink"
                  to="/authentication?view=register"
                >
                  Sign up
                </Link>
              </>
            )}
            <button
              type="button"
              ref={toggle}
              aria-label="Toggle navigation"
              aria-expanded={mobile}
              onClick={() => setMobile(true)}
              className="app-toggle flex h-10 w-10 cursor-pointer items-center justify-center rounded-md text-tp-ink hover:bg-tp-surface min-[960px]:hidden"
            >
              <LuMenu className="h-5 w-5" aria-hidden />
            </button>
          </div>
        </div>
      </header>
      <MobileNav items={items} isOpen={mobile} onClose={() => setMobile(false)} />
    </>
  );
}
