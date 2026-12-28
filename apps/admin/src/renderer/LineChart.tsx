interface Series { label: string; color: string; values: Array<number | null> }

/** Minimal dependency-free SVG line chart, 0–100 scale. */
export function LineChart({ times, series, height = 160 }: { times: number[]; series: Series[]; height?: number }) {
  const w = 900, h = height, pad = 28;
  if (times.length < 2) return null;
  const t0 = times[0]!, t1 = times[times.length - 1]!;
  const x = (t: number) => pad + ((t - t0) / Math.max(1, t1 - t0)) * (w - pad - 8);
  const y = (v: number) => h - 18 - (v / 100) * (h - 30);
  const path = (vals: Array<number | null>) => {
    let d = '', pen = false;
    vals.forEach((v, i) => {
      if (v === null) { pen = false; return; }
      d += `${pen ? 'L' : 'M'}${x(times[i]!).toFixed(1)},${y(v).toFixed(1)}`; pen = true;
    });
    return d;
  };
  const days: number[] = [];
  for (let d = new Date(t0).setHours(0, 0, 0, 0) + 86_400_000; d < t1; d += 86_400_000) days.push(d);
  return (
    <figure className="chart" dir="ltr">
      <svg viewBox={`0 0 ${w} ${h}`} role="img">
        {[0, 50, 100].map((g) => (
          <g key={g}><line x1={pad} x2={w - 8} y1={y(g)} y2={y(g)} className="grid" /><text x={pad - 6} y={y(g) + 4} textAnchor="end" className="axis">{g}</text></g>
        ))}
        {days.map((d) => (<g key={d}><line x1={x(d)} x2={x(d)} y1={y(100)} y2={y(0)} className="grid" /><text x={x(d) + 3} y={h - 4} className="axis">{new Date(d).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric' })}</text></g>))}
        {series.map((s) => <path key={s.label} d={path(s.values)} stroke={s.color} fill="none" strokeWidth={1.6} />)}
      </svg>
      <figcaption>{series.map((s) => <span key={s.label}><i style={{ background: s.color }} />{s.label}</span>)}</figcaption>
    </figure>
  );
}
