import type { ButtonHTMLAttributes, ReactNode } from "react";

type Variant = "primary" | "secondary" | "quiet" | "danger";

const base =
  "inline-flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-60";
const variants: Record<Variant, string> = {
  primary: "bg-accent text-accent-ink hover:opacity-90",
  secondary: "border border-line-strong bg-surface text-ink hover:bg-surface-2",
  quiet: "text-ink underline underline-offset-4 hover:bg-surface-2",
  danger: "border border-refuse bg-surface text-refuse hover:bg-refuse-soft",
};

export function Button({
  variant = "secondary",
  busy,
  busyLabel,
  children,
  className = "",
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; busy?: boolean; busyLabel?: ReactNode }) {
  return (
    <button {...rest} className={`${base} ${variants[variant]} ${className}`} aria-busy={busy || undefined} disabled={rest.disabled || busy}>
      {busy && <Spinner />}
      {busy && busyLabel ? busyLabel : children}
    </button>
  );
}

export function Spinner() {
  return (
    <svg className="h-4 w-4 motion-safe:animate-spin" viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeOpacity="0.3" strokeWidth="3" />
      <path d="M21 12a9 9 0 0 0-9-9" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

export function CrossIcon({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 16 16" aria-hidden="true">
      <path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
    </svg>
  );
}

export function CheckIcon({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 16 16" aria-hidden="true">
      <path d="M3 8.5l3.2 3L13 4.5" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function WarnIcon({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 16 16" aria-hidden="true">
      <path d="M8 2l6.5 12h-13z" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
      <path d="M8 6.5v3.5M8 12v.2" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

export function StatusPill({ allowed, size = "md" }: { allowed: boolean; size?: "md" | "lg" }) {
  const cls = size === "lg" ? "px-3 py-1.5 text-base" : "px-2.5 py-1 text-sm";
  return allowed ? (
    <span className={`inline-flex items-center gap-1.5 rounded-full bg-legal font-semibold text-legal-ink ${cls}`}>
      <CheckIcon /> Allowed
    </span>
  ) : (
    <span className={`inline-flex items-center gap-1.5 rounded-full bg-refuse font-semibold text-refuse-ink ${cls}`}>
      <CrossIcon /> Refused
    </span>
  );
}

export function Section({ id, title, kicker, children, intro }: { id: string; title: string; kicker?: string; intro?: ReactNode; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="min-w-0 scroll-mt-20 rounded-2xl border border-line bg-surface p-4 sm:p-6">
      {kicker && <p className="mb-1 text-xs font-semibold tracking-wide text-muted uppercase">{kicker}</p>}
      <h2 id={`${id}-title`} className="text-xl font-bold tracking-tight sm:text-2xl">
        {title}
      </h2>
      {intro && <div className="mt-2 max-w-3xl text-[15px] leading-relaxed text-muted">{intro}</div>}
      <div className="mt-4">{children}</div>
    </section>
  );
}

export type Notice = { tone: "error" | "success" | "info"; text: string } | null;

export function NoticeLine({ notice }: { notice: Notice }) {
  return (
    <div aria-live="polite" className="min-h-0">
      {notice && (
        <p
          role={notice.tone === "error" ? "alert" : undefined}
          className={`mt-3 rounded-lg border px-3 py-2 text-sm ${
            notice.tone === "error"
              ? "border-refuse bg-refuse-soft text-ink"
              : notice.tone === "success"
                ? "border-legal bg-legal-soft text-ink"
                : "border-line-strong bg-surface-2 text-ink"
          }`}
        >
          {notice.tone === "error" && <strong className="text-refuse">Problem: </strong>}
          {notice.tone === "success" && <strong className="text-legal">Done. </strong>}
          {notice.text}
        </p>
      )}
    </div>
  );
}
