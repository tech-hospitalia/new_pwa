import type { AnchorHTMLAttributes, ComponentProps, ReactNode } from 'react';

/**
 * Accessible primitives. Styling uses tenant CSS variables (--brand-*) and logical properties only, so the same
 * components render correctly in RTL and LTR. Server-component safe (no hooks).
 */
type Variant = 'primary' | 'secondary' | 'ghost';

const base =
  'inline-flex items-center justify-center gap-2 rounded-lg px-4 min-h-11 font-semibold text-base ' +
  'focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand-primary-strong)] ' +
  'disabled:opacity-60 disabled:cursor-not-allowed transition-colors';

const variants: Record<Variant, string> = {
  primary: 'bg-[var(--brand-primary)] text-[var(--brand-on-primary)] hover:bg-[var(--brand-primary-strong)]',
  secondary: 'border-2 border-[var(--brand-primary-strong)] text-[var(--brand-primary-strong)] bg-transparent hover:bg-black/5',
  ghost: 'text-[var(--brand-primary-strong)] underline-offset-4 hover:underline',
};

/** React 19: `ref` is an ordinary prop, so focus can be restored to a Button (ComponentProps includes it). */
export function Button({ variant = 'primary', className = '', ...rest }: ComponentProps<'button'> & { variant?: Variant }) {
  return <button {...rest} className={`${base} ${variants[variant]} ${className}`} />;
}

export function ButtonLink({ variant = 'primary', className = '', ...rest }: AnchorHTMLAttributes<HTMLAnchorElement> & { variant?: Variant }) {
  return <a {...rest} className={`${base} ${variants[variant]} ${className}`} />;
}

export function Card({ title, children, as: Heading = 'h2' }: { title?: string; children: ReactNode; as?: 'h2' | 'h3' }) {
  return (
    <section className="rounded-2xl border border-black/10 bg-white/80 p-5 shadow-sm">
      {title ? <Heading className="mb-2 text-lg font-semibold text-[var(--brand-text)]">{title}</Heading> : null}
      {children}
    </section>
  );
}

type Tone = 'info' | 'warning' | 'error' | 'success';
const tones: Record<Tone, string> = {
  info: 'border-sky-700 bg-sky-50 text-sky-950',
  warning: 'border-amber-700 bg-amber-50 text-amber-950',
  error: 'border-red-700 bg-red-50 text-red-950',
  success: 'border-emerald-700 bg-emerald-50 text-emerald-950',
};

export function Alert({ tone = 'info', title, children }: { tone?: Tone; title?: string; children: ReactNode }) {
  // role=alert only for errors so screen readers are not interrupted by informational notices.
  return (
    <div role={tone === 'error' ? 'alert' : 'note'} className={`rounded-xl border-s-4 p-4 ${tones[tone]}`}>
      {title ? <p className="font-semibold">{title}</p> : null}
      <div>{children}</div>
    </div>
  );
}

export function SkipLink({ href = '#main', children }: { href?: string; children: ReactNode }) {
  return (
    <a
      href={href}
      className="sr-only focus:not-sr-only focus:absolute focus:start-2 focus:top-2 focus:z-50 focus:rounded focus:bg-white focus:p-3 focus:text-black"
    >
      {children}
    </a>
  );
}

export function StatusBadge({ label }: { label: string }) {
  return <span className="inline-block rounded-full border border-current px-3 py-0.5 text-sm font-medium">{label}</span>;
}
export { Icon, type IconName } from './icons.js';

/**
 * W-5 (ADR-0019 §6): a polite live region that is always in the page. Change its children to announce; a region inserted together
 * with its text is often not announced at all.
 */
export function LiveStatus({ children, className, testId }: { children?: ReactNode; className?: string; testId?: string }) {
  return (
    <div role="status" className={className} data-testid={testId}>
      {children}
    </div>
  );
}

/**
 * W-4 (ADR-0019 §5): asks before an irreversible or authority-granting action. Labelled group; the confirm button takes focus when the
 * panel appears; both buttons are unavailable while the action is in flight.
 */
export function ConfirmPanel(p: {
  label: string;
  text: ReactNode;
  confirmLabel: string;
  cancelLabel: string;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <div role="group" aria-label={p.label} className="grid w-full gap-3 rounded-xl border border-amber-700/40 bg-amber-50 p-3">
      <div>{p.text}</div>
      <div className="flex flex-wrap gap-3">
        <Button autoFocus disabled={p.busy} onClick={p.onConfirm}>
          {p.confirmLabel}
        </Button>
        <Button variant="ghost" disabled={p.busy} onClick={p.onCancel}>
          {p.cancelLabel}
        </Button>
      </div>
    </div>
  );
}
