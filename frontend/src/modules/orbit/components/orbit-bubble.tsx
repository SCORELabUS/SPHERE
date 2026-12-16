import { forwardRef, type ButtonHTMLAttributes } from 'react';
import { MdClose } from 'react-icons/md';
import OrbitLogo from './orbit-logo';

type Props = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children' | 'type'> & {
  open: boolean;
  busy?: boolean;
  /** A dot on the closed bubble, e.g. a reply or a proposal waiting; say what it means in the label. */
  dot?: boolean;
};

/**
 * ORBIT's round button, the same in the corner of every signed-in page and in the
 * pricing editor. It draws only the button: placing it is up to whoever shows it.
 */
const OrbitBubble = forwardRef<HTMLButtonElement, Props>(function OrbitBubble(
  { open, busy = false, dot = false, className = '', ...props },
  ref
) {
  return (
    <button
      ref={ref}
      type="button"
      {...props}
      className={`relative flex h-14 w-14 cursor-pointer items-center justify-center rounded-full bg-tp-primary text-tp-on-primary shadow-elevation-3 transition-transform duration-150 hover:scale-[1.06] active:scale-95 ${className}`}
    >
      {open ? <MdClose size={24} /> : <OrbitLogo busy={busy} className="h-8 w-8" />}
      {dot && !open ? (
        <span className="absolute -right-0.5 -top-0.5 h-3.5 w-3.5 rounded-full border-2 border-tp-canvas bg-tp-severity-success" />
      ) : null}
    </button>
  );
});

export default OrbitBubble;
