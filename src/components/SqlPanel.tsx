import { useState } from "react";
import type { SqlShown } from "../types";

const KW = /\b(SELECT|FROM|WHERE|JOIN|LEFT|CROSS|LATERAL|ON|AND|OR|NOT|IN|AS|WITH|ORDER|BY|LIMIT|INSERT|INTO|VALUES|UPDATE|SET|DELETE|RETURNING|BEGIN|COMMIT|ROLLBACK|FOR|EXISTS|UNION|OVER|PARTITION|WINDOW|LAG|CASE|WHEN|THEN|ELSE|END|IS|NULL|DESC|ASC|FILTER|COUNT|MIN|MAX|CREATE|OR REPLACE|FUNCTION|RETURNS|TABLE|LANGUAGE|STABLE|DISTINCT|NULLS|FIRST)\b/gi;

/** Tiny highlighter: keywords, strings, comments, $params. Enough to read, no library. */
function highlight(sql: string) {
  const out: Array<{ t: string; c?: string }> = [];
  const re = /(--[^\n]*)|('(?:[^']|'')*')|(\$\d+)|(\$fn\$|\$function\$)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  const pushPlain = (s: string) => {
    let i = 0;
    let k: RegExpExecArray | null;
    KW.lastIndex = 0;
    while ((k = KW.exec(s))) {
      if (k.index > i) out.push({ t: s.slice(i, k.index) });
      out.push({ t: k[0], c: "text-code-kw" });
      i = k.index + k[0].length;
    }
    if (i < s.length) out.push({ t: s.slice(i) });
  };
  while ((m = re.exec(sql))) {
    if (m.index > last) pushPlain(sql.slice(last, m.index));
    if (m[1]) out.push({ t: m[1], c: "text-code-muted" });
    else if (m[2]) out.push({ t: m[2], c: "text-code-str" });
    else out.push({ t: m[0], c: "text-code-str font-semibold" });
    last = m.index + m[0].length;
  }
  if (last < sql.length) pushPlain(sql.slice(last));
  return out.map((p, i) => (p.c ? <span key={i} className={p.c}>{p.t}</span> : <span key={i}>{p.t}</span>));
}

export function SqlPanel({ sql, functionSource }: { sql: SqlShown | null; functionSource: string }) {
  const [showFn, setShowFn] = useState(false);
  return (
    <section id="sql" aria-labelledby="sql-title" className="scroll-mt-20 overflow-hidden rounded-2xl bg-code-bg text-code-ink">
      <div className="flex flex-wrap items-center gap-2 border-b border-white/10 px-4 py-3">
        <h2 id="sql-title" className="font-mono text-sm font-semibold">
          SQL: {sql ? sql.title : "nothing run yet"}
        </h2>
        {functionSource && (
          <button
            type="button"
            onClick={() => setShowFn((v) => !v)}
            aria-expanded={showFn}
            className="ml-auto inline-flex min-h-11 items-center rounded-lg border border-white/25 px-3 font-mono text-xs hover:bg-white/10"
          >
            {showFn ? "Hide" : "Show"} the nox_check_swap function
          </button>
        )}
      </div>
      <div className="grid gap-0 lg:grid-cols-[1.5fr_1fr]">
        <pre className="max-h-[420px] overflow-auto p-4 font-mono text-[12.5px] leading-relaxed whitespace-pre" tabIndex={0} aria-label="SQL query">
          {sql ? highlight(sql.text) : <span className="text-code-muted">-- Press a button above and the exact query it ran shows here.</span>}
        </pre>
        <div className="border-t border-white/10 p-4 lg:border-t-0 lg:border-l">
          <h3 className="font-mono text-xs text-code-muted">Parameters</h3>
          <pre className="mt-1 max-h-[200px] overflow-auto font-mono text-[12.5px] whitespace-pre-wrap text-code-str" tabIndex={0}>
            {sql ? sql.params.map((p, i) => `$${i + 1} = ${JSON.stringify(p)}`).join("\n") : "none yet"}
          </pre>
          {sql?.highlight && (
            <>
              <h3 className="mt-4 font-mono text-xs text-code-muted">What it found</h3>
              <p className="mt-1 font-mono text-[13px] leading-relaxed">
                {sql.highlight.times?.map((t, i) => (
                  <span key={i}>
                    {i > 0 && <span className="text-code-muted"> then </span>}
                    <mark className="rounded bg-white/10 px-1 font-semibold text-code-str">{t}</mark>
                  </span>
                ))}
                {sql.highlight.rest !== undefined && (
                  <>
                    <br />
                    <span className="text-code-muted">rest_hours = </span>
                    <mark className="rounded bg-white/10 px-1 font-semibold text-code-kw">{sql.highlight.rest}</mark>
                  </>
                )}
              </p>
            </>
          )}
        </div>
      </div>
      {showFn && (
        <pre className="max-h-[480px] overflow-auto border-t border-white/10 p-4 font-mono text-[12px] leading-relaxed whitespace-pre" tabIndex={0} aria-label="nox_check_swap function source">
          {highlight(functionSource)}
        </pre>
      )}
    </section>
  );
}
