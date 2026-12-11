// Renders one graph row (lanes, commit dot, ref labels).
import type { GraphRow, RefLabel } from '../api';
import { laneFg, laneHalo, laneVar } from '../tokens';

export const LANE_X0 = 16;
export const LANE_STEP = 18;
export const laneX = (l: number) => LANE_X0 + l * LANE_STEP;

/** Graph column width based on the widest row (min. 84 px as in the design). */
export const graphWidth = (lanes: number) => Math.max(84, laneX(Math.max(0, lanes - 1)) + 14);

/** The dashed link from the working-copy node down to the HEAD commit, drawn in the rows it crosses. */
export interface WcLink { column: number; color: number; end: boolean }

export function GraphCell({ row, colorOf, width, height, isHead, wc }: {
  row: GraphRow;
  colorOf: (lane: number) => number;
  width: number;
  height: number;
  isHead: boolean;
  wc?: WcLink;
}) {
  const mid = height / 2;
  const paths = row.segments.map((s, i) => {
    const xf = laneX(s.from);
    const xt = laneX(s.to);
    const color = laneVar(colorOf(s.lane));
    let d: string;
    if (s.from === s.to) {
      d = s.half === 0 ? `M${xf} 0V${mid}` : `M${xf} ${mid}V${height}`;
    } else {
      const sign = xt > xf ? 1 : -1;
      const r = Math.min(10, mid - 1, Math.abs(xt - xf));
      d = s.half === 0
        // down lane `from`, a curve, then horizontally into the dot
        ? `M${xf} 0V${mid - r}Q${xf} ${mid} ${xf + sign * r} ${mid}H${xt}`
        // horizontally from the dot, a curve, then down lane `to`
        : `M${xf} ${mid}H${xt - sign * r}Q${xt} ${mid} ${xt} ${mid + r}V${height}`;
    }
    return <path key={i} d={d} stroke={color} stroke-width="2" fill="none" stroke-linecap="round" />;
  });
  const color = laneVar(colorOf(row.lane));
  const cx = laneX(row.column);
  const merge = row.parents.length > 1;
  return (
    <svg width={width} height={height} style={{ flex: `0 0 ${width}px`, overflow: 'visible' }} aria-hidden="true">
      {wc && (
        <path d={`M${laneX(wc.column)} 0V${wc.end ? mid - 7 : height}`} stroke={laneVar(wc.color)} stroke-width="2" stroke-dasharray="3 3"
          fill="none" opacity=".8" />
      )}
      {paths}
      {isHead && <circle cx={cx} cy={mid} r="6.5" fill="none" stroke={color} stroke-opacity=".35" stroke-width="3" />}
      <circle cx={cx} cy={mid} r="4" fill={merge ? 'var(--panel)' : color} stroke={color} stroke-width="2" />
    </svg>
  );
}

export function RefChip({ r }: { r: RefLabel }) {
  if (r.kind === 'tag') {
    return <span class="ref" style={{ background: 'var(--track)', color: 'var(--text)' }}>{r.name}</span>;
  }
  if (r.kind === 'head') {
    return <span class="ref" style={{ background: 'var(--head-bg)', color: 'var(--head-text)' }}>HEAD</span>;
  }
  return (
    <span class="ref" style={{ borderColor: laneVar(r.color), background: r.isHead ? laneHalo(r.color) : 'transparent', color: laneFg(r.color) }}>
      {r.isHead ? `${r.name} · HEAD` : r.name}
    </span>
  );
}
