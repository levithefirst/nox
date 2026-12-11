import { clock, hours } from "../format";

/**
 * A 24 hour rest dial: 96 quarter-hour ticks around the clock, midnight at the top.
 * The ticks inside the rest gap light up in order on mount (opacity only), and the outer dashed arc is the rule.
 */
export function RestDial(p: { prevStart: string; prevEnd: string; nextStart: string; nextEnd: string; rest: number; rule: number; allowed: boolean; name: string }) {
  const C = 170;
  const R = 132;
  const hourOf = (iso: string) => {
    const [h, m] = clock(iso).split(":").map(Number);
    return h + m / 60;
  };
  const ang = (h: number) => ((h % 24) / 24) * Math.PI * 2 - Math.PI / 2;
  const pt = (h: number, r: number) => [C + r * Math.cos(ang(h)), C + r * Math.sin(ang(h))];
  const span = (s: number, e: number) => ((e - s) % 24 + 24) % 24;
  const inArc = (h: number, s: number, len: number) => span(s, h) < len - 1e-6;
  const arc = (r: number, s: number, len: number) => {
    const l = Math.min(len, 23.999);
    const [x0, y0] = pt(s, r);
    const [x1, y1] = pt(s + l, r);
    return "M " + x0.toFixed(2) + " " + y0.toFixed(2) + " A " + r + " " + r + " 0 " + (l > 12 ? 1 : 0) + " 1 " + x1.toFixed(2) + " " + y1.toFixed(2);
  };
  const ps = hourOf(p.prevStart);
  const pe = hourOf(p.prevEnd);
  const ns = hourOf(p.nextStart);
  const ne = hourOf(p.nextEnd);
  const overlap = p.rest < 0;
  const restLen = overlap ? 0 : Math.min(24, p.rest);
  const prevLen = Math.max(0.25, Math.min(span(ps, pe) || 24, 24 - restLen));
  const nextLen = Math.max(0.25, Math.min(span(ns, ne) || 24, 24 - restLen));
  const ruleLen = Math.min(24, p.rule);
  const ruleEndIso = new Date(new Date(p.prevEnd).getTime() + p.rule * 36e5).toISOString();
  const status = p.allowed ? "var(--nox-legal)" : "var(--nox-refuse)";
  const ticks = Array.from({ length: 96 }, (_, i) => i / 4);
  const restOrder = (h: number) => Math.round(span(pe, h) * 4);
  const [rx, ry] = pt(pe + ruleLen, 150);
  const labels = [0, 6, 12, 18];
  return (
    <figure className="w-full max-w-[340px]">
      <svg
        viewBox="0 0 340 340"
        className="block h-auto w-full"
        role="img"
        aria-label={p.name + ": " + (overlap ? "the two shifts overlap." : hours(p.rest) + " of rest between " + clock(p.prevEnd) + " and " + clock(p.nextStart) + ". The rule is " + hours(p.rule) + ", so the earliest legal start is " + clock(ruleEndIso) + ".")}
      >
        <circle cx={C} cy={C} r={R + 6} fill="var(--nox-surface)" stroke="var(--nox-line)" />
        {ticks.map((h) => {
          const major = h % 1 === 0;
          const isRest = !overlap && inArc(h, pe, restLen);
          const isShift = inArc(h, ps, prevLen) || inArc(h, ns, nextLen);
          const r1 = major ? R - 15 : R - 9;
          const [x0, y0] = pt(h, r1);
          const [x1, y1] = pt(h, R);
          return (
            <line
              key={h}
              x1={x0}
              y1={y0}
              x2={x1}
              y2={y1}
              stroke={isRest ? status : isShift ? "var(--nox-ink)" : "var(--nox-line-strong)"}
              strokeWidth={isRest ? 3 : major ? 2 : 1.2}
              strokeLinecap="round"
              opacity={isRest || isShift ? 1 : 0.55}
              className={isRest ? "nx-tick-on" : undefined}
              style={isRest ? { animationDelay: 150 + restOrder(h) * 18 + "ms" } : undefined}
            />
          );
        })}
        <path d={arc(R - 26, ps, prevLen)} fill="none" stroke="var(--nox-ink)" strokeWidth={8} strokeLinecap="round" opacity={0.85} />
        <path d={arc(R - 26, ns, nextLen)} fill="none" stroke="var(--nox-ink)" strokeWidth={8} strokeLinecap="round" opacity={0.85} />
        <path d={arc(150, pe, ruleLen)} fill="none" stroke="var(--nox-ink)" strokeWidth={1.6} strokeDasharray="4 4" />
        <circle cx={rx} cy={ry} r={4} fill="var(--nox-ink)" />
        {labels.map((h) => {
          const [x, y] = pt(h, R - 40);
          return (
            <text key={h} x={x} y={y + 4} fontSize={11} textAnchor="middle" fill="var(--nox-muted)" className="font-mono">
              {String(h).padStart(2, "0")}
            </text>
          );
        })}
        <text x={C} y={C - 26} fontSize={12} textAnchor="middle" fill="var(--nox-muted)" className="font-mono" letterSpacing="1.2">
          {overlap ? "OVERLAP" : "REST"}
        </text>
        <text x={C} y={C + 24} fontSize={58} textAnchor="middle" fill={status} className="font-display">
          {overlap ? "0h" : Math.round(p.rest * 100) / 100 + "h"}
        </text>
        <text x={C} y={C + 48} fontSize={13} textAnchor="middle" fill="var(--nox-ink)">
          rule {p.rule}h, earliest {clock(ruleEndIso)}
        </text>
      </svg>
      <figcaption className="mt-2 text-center text-sm text-muted">
        24 hours, midnight at the top. Dark arcs are {p.name}'s shifts, coloured ticks are the rest, the dashed arc is the rule.
      </figcaption>
    </figure>
  );
}
