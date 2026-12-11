import { useState } from "react";
import type { DeployInfo } from "../types";
import { NoxLogo } from "./NoxLogo";

function contextLabel(d: DeployInfo | null): { text: string; detail: string | null } {
  if (!d) return { text: "Connecting", detail: null };
  if (d.isProduction) return { text: "Live site", detail: "DB branch: production" };
  if (d.context === "deploy-preview") return { text: "Sandbox: deploy preview", detail: `DB branch: ${d.branch ?? d.database}` };
  if (d.context === "branch-deploy") return { text: "Sandbox: branch deploy", detail: `DB branch: ${d.branch ?? d.database}` };
  return { text: `Local: ${d.context}`, detail: `DB: ${d.database}` };
}

export function Header({ deploy }: { deploy: DeployInfo | null }) {
  const [theme, setTheme] = useState<string>(() => document.documentElement.getAttribute("data-theme") || "light");
  const next = theme === "dark" ? "light" : "dark";
  const flip = () => {
    document.documentElement.setAttribute("data-theme", next);
    localStorage.setItem("nox-theme", next);
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", next === "dark" ? "#0B1020" : "#F4F6F9");
    setTheme(next);
  };
  const label = contextLabel(deploy);
  return (
    <header className="sticky top-0 z-20 border-b border-line bg-bg/95 backdrop-blur">
      <div className="mx-auto flex max-w-6xl items-center gap-3 px-4 py-2">
        <a href="#top" className="flex min-h-11 items-center gap-2 text-2xl font-extrabold tracking-tight text-accent" aria-label="Nox, back to top">
          <NoxLogo className="h-7 w-7 shrink-0" />
          <span>Nox</span>
        </a>
        <span
          className={`inline-flex min-w-0 items-center gap-1.5 rounded-2xl border px-2.5 py-1 text-xs font-semibold sm:rounded-full ${
            deploy?.isProduction ? "border-line-strong text-ink" : "border-warn bg-warn-soft text-ink"
          }`}
          title={deploy ? `Database endpoint: ${deploy.database}` : undefined}
        >
          <span aria-hidden="true" className={`h-2 w-2 shrink-0 rounded-full ${deploy?.isProduction ? "bg-legal" : "bg-warn"}`} />
          <span className="flex min-w-0 flex-col leading-tight sm:flex-row sm:gap-1">
            <span className="truncate">{label.text}</span>
            {label.detail && (
              <span className="truncate font-normal text-muted" data-testid="db-branch">
                <span className="hidden sm:inline">· </span>
                {label.detail}
              </span>
            )}
          </span>
        </span>
        <div className="ml-auto flex items-center gap-1">
          <button
            type="button"
            onClick={flip}
            aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
            className="inline-flex h-11 w-11 items-center justify-center rounded-lg border border-line-strong bg-surface text-ink hover:bg-surface-2"
          >
            {theme === "dark" ? (
              <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden="true">
                <circle cx="12" cy="12" r="4.5" fill="none" stroke="currentColor" strokeWidth="2" />
                <path d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M4.9 19.1l1.8-1.8M17.3 6.7l1.8-1.8" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
              </svg>
            ) : (
              <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden="true">
                <path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
              </svg>
            )}
          </button>
        </div>
      </div>
    </header>
  );
}
