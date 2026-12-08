import { Fragment, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';
import { colors, fonts } from '~/theme';
import { inkOn, niceMax, type ChartPoint } from './overviewData';

/** Charts drawn with plain views (no SVG dependency): a 2px line made of rotated segments over a
 * 10% wash, bars with a 4px rounded data end, a donut built from rotated half discs. Every chart
 * reserves a readout line above the plot — a tapped mark's value shows there, so the plot never
 * jumps and nothing hides under a finger. */

export const SERIES = colors.primary;
/** The series hue at ~10% over the white card — the area wash under the line. */
const WASH = '#F0EDFF';
/** Lighter step of the series ramp: meter tracks. */
export const TRACK = '#E6E0FF';
const GRID = '#ECEAF3';
const BASELINE = '#CFCBDD';
const INK = colors.foreground;
const INK_2 = '#6B6880';
const SURFACE = '#FFFFFF';

const AXIS_W = 46;
const X_BAND = 22;
const TOP_PAD = 8;

function useWidth(): [number, (e: LayoutChangeEvent) => void] {
  const [width, setWidth] = useState(0);
  return [width, (e) => setWidth(Math.round(e.nativeEvent.layout.width))];
}

/** Value first (it's what the reader came for), label after. */
export function Readout({ value, label }: { value: string; label?: string }) {
  return (
    <View style={styles.readout}>
      <Text style={styles.readoutValue} numberOfLines={1}>
        {value}
      </Text>
      {label ? (
        <Text style={styles.readoutLabel} numberOfLines={1}>
          {label}
        </Text>
      ) : null}
    </View>
  );
}

function YAxis({ max, plotH, width, format }: { max: number; plotH: number; width: number; format: (v: number) => string }) {
  const ticks = [max, max / 2, 0];
  return (
    <>
      {ticks.map((tick, i) => {
        const y = TOP_PAD + (plotH * i) / 2;
        return (
          <Fragment key={i}>
            <View pointerEvents="none" style={[styles.grid, { top: y, left: AXIS_W, width: width - AXIS_W, backgroundColor: tick === 0 ? BASELINE : GRID }]} />
            <Text style={[styles.tick, { top: y - 7, width: AXIS_W - 8 }]} numberOfLines={1}>
              {format(tick)}
            </Text>
          </Fragment>
        );
      })}
    </>
  );
}

function XLabels({ points, xs, width, minGap = 46 }: { points: ChartPoint[]; xs: number[]; width: number; minGap?: number }) {
  if (points.length === 0) return null;
  const step = points.length > 1 ? xs[1] - xs[0] : minGap;
  const every = Math.max(1, Math.ceil(minGap / Math.max(1, step)));
  return (
    <>
      {points.map((p, i) => {
        if (i % every !== 0) return null;
        const left = Math.min(Math.max(xs[i] - 26, AXIS_W - 10), width - 52);
        return (
          <Text key={p.key} style={[styles.xLabel, { left }]} numberOfLines={1}>
            {p.short}
          </Text>
        );
      })}
    </>
  );
}

interface PlotProps {
  points: ChartPoint[];
  height?: number;
  selected: number | null;
  onSelect: (index: number | null) => void;
  /** Axis tick text. */
  formatTick: (value: number) => string;
  /** Screen-reader text for one point. */
  describe: (point: ChartPoint) => string;
}

/** Trend over time: a single 2px line with a light wash under it, an end dot, and a crosshair on
 * the tapped point. Negative buckets (refund-heavy hours) are drawn on the baseline; the readout
 * still shows their real value. */
export function LineChart({ points, height = 180, selected, onSelect, formatTick, describe }: PlotProps) {
  const [width, onLayout] = useWidth();
  const plotH = height - X_BAND - TOP_PAD;
  const plotW = Math.max(0, width - AXIS_W - 10);
  const max = niceMax(Math.max(0, ...points.map((p) => p.value)));
  const n = points.length;
  const xs = points.map((_, i) => AXIS_W + 4 + (n === 1 ? plotW / 2 : (i * plotW) / (n - 1)));
  const ys = points.map((p) => TOP_PAD + plotH - (Math.max(0, p.value) / max) * plotH);
  const base = TOP_PAD + plotH;
  const step = n > 1 ? plotW / (n - 1) : plotW;
  const marker = selected ?? n - 1;

  return (
    <View style={{ height }} onLayout={onLayout}>
      {width > 0 ? (
        <>
          {/* Wash: per segment, a rectangle down to the baseline plus a border-trick triangle. */}
          {xs.slice(0, -1).map((x1, i) => {
            const x2 = xs[i + 1];
            const y1 = ys[i];
            const y2 = ys[i + 1];
            const low = Math.max(y1, y2);
            const dx = x2 - x1;
            const dy = Math.abs(y2 - y1);
            return (
              <Fragment key={`a${i}`}>
                <View pointerEvents="none" style={{ position: 'absolute', left: x1, top: low, width: dx, height: base - low, backgroundColor: WASH }} />
                {dy >= 0.5 ? (
                  <View
                    pointerEvents="none"
                    style={
                      y1 < y2
                        ? { position: 'absolute', left: x1, top: y1, borderLeftWidth: dx, borderTopWidth: dy, borderLeftColor: WASH, borderTopColor: 'transparent' }
                        : { position: 'absolute', left: x1, top: y2, borderRightWidth: dx, borderTopWidth: dy, borderRightColor: WASH, borderTopColor: 'transparent' }
                    }
                  />
                ) : null}
              </Fragment>
            );
          })}
          <YAxis max={max} plotH={plotH} width={width} format={formatTick} />
          {selected != null ? <View pointerEvents="none" style={[styles.crosshair, { left: xs[selected], top: TOP_PAD, height: plotH }]} /> : null}
          {/* The line: rotated 2px segments, with round joints. */}
          {xs.slice(0, -1).map((x1, i) => {
            const x2 = xs[i + 1];
            const y1 = ys[i];
            const y2 = ys[i + 1];
            const len = Math.hypot(x2 - x1, y2 - y1);
            return (
              <View
                key={`s${i}`}
                pointerEvents="none"
                style={[
                  styles.segment,
                  { left: (x1 + x2) / 2 - len / 2, top: (y1 + y2) / 2 - 1, width: len, transform: [{ rotate: `${Math.atan2(y2 - y1, x2 - x1)}rad` }] },
                ]}
              />
            );
          })}
          {xs.map((x, i) => (
            <View key={`j${i}`} pointerEvents="none" style={[styles.joint, { left: x - 1, top: ys[i] - 1 }]} />
          ))}
          {n > 0 ? <View pointerEvents="none" style={[styles.dot, { left: xs[marker] - 6, top: ys[marker] - 6 }]} /> : null}
          <XLabels points={points} xs={xs} width={width} />
          {/* Tap targets: the whole column around each point, not the 2px line. */}
          {points.map((p, i) => (
            <Pressable
              key={`t${p.key}`}
              accessibilityRole="button"
              accessibilityLabel={describe(p)}
              onPress={() => onSelect(selected === i ? null : i)}
              style={{ position: 'absolute', top: 0, bottom: 0, left: xs[i] - Math.max(step, 24) / 2, width: Math.max(step, 24) }}
            />
          ))}
        </>
      ) : null}
    </View>
  );
}

/** Magnitude per bucket: columns ≤24px wide, 4px rounded tops, square on the baseline. A tapped
 * column stays full strength and the rest step back. */
export function ColumnChart({ points, height = 170, selected, onSelect, formatTick, describe }: PlotProps) {
  const [width, onLayout] = useWidth();
  const plotH = height - X_BAND - TOP_PAD;
  const plotW = Math.max(0, width - AXIS_W - 6);
  const max = niceMax(Math.max(0, ...points.map((p) => p.value)));
  const n = Math.max(1, points.length);
  const slot = plotW / n;
  const barW = Math.max(2, Math.min(24, slot - 2));
  const xs = points.map((_, i) => AXIS_W + 4 + i * slot + slot / 2);
  const radius = Math.min(4, barW / 2);

  return (
    <View style={{ height }} onLayout={onLayout}>
      {width > 0 ? (
        <>
          <YAxis max={max} plotH={plotH} width={width} format={formatTick} />
          {points.map((p, i) => {
            const h = (Math.max(0, p.value) / max) * plotH;
            return (
              <Pressable
                key={p.key}
                accessibilityRole="button"
                accessibilityLabel={describe(p)}
                onPress={() => onSelect(selected === i ? null : i)}
                style={{ position: 'absolute', top: 0, height: TOP_PAD + plotH, left: xs[i] - slot / 2, width: slot, alignItems: 'center', justifyContent: 'flex-end' }}
              >
                {h > 0 ? (
                  <View
                    style={{
                      width: barW,
                      height: Math.max(2, h),
                      backgroundColor: SERIES,
                      borderTopLeftRadius: radius,
                      borderTopRightRadius: radius,
                      opacity: selected == null || selected === i ? 1 : 0.35,
                    }}
                  />
                ) : null}
              </Pressable>
            );
          })}
          <XLabels points={points} xs={xs} width={width} />
        </>
      ) : null}
    </View>
  );
}

export interface DonutPart {
  key: string;
  label: string;
  value: number;
  color: string;
}

/** One wedge of `sweep` (≤180°) degrees starting at `start`, clockwise from 12 o'clock: a left
 * half disc, turned by `sweep` inside a window onto the right half, the whole thing turned to
 * `start`. */
function Wedge({ size, start, sweep, color, dim }: { size: number; start: number; sweep: number; color: string; dim: boolean }) {
  const half = size / 2;
  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, { transform: [{ rotate: `${start}deg` }], opacity: dim ? 0.3 : 1 }]}>
      <View style={{ position: 'absolute', left: half, top: 0, width: half, height: size, overflow: 'hidden' }}>
        <View style={{ position: 'absolute', left: -half, top: 0, width: size, height: size, transform: [{ rotate: `${sweep}deg` }] }}>
          <View style={{ width: half, height: size, backgroundColor: color, borderTopLeftRadius: half, borderBottomLeftRadius: half }} />
        </View>
      </View>
    </View>
  );
}

/** Part-to-whole at a glance for a handful of parts (payment methods). The legend beside it
 * carries every name, amount and share, so the ring itself needs no labels. */
export function Donut({
  parts,
  size = 156,
  thickness = 22,
  selected,
  center,
}: {
  parts: DonutPart[];
  size?: number;
  thickness?: number;
  selected: string | null;
  center: ReactNode;
}) {
  const total = parts.reduce((sum, p) => sum + Math.max(0, p.value), 0);
  let angle = 0;
  const wedges: { key: string; start: number; sweep: number; color: string; dim: boolean }[] = [];
  const seams: number[] = [];
  for (const part of parts) {
    const sweep = total > 0 ? (Math.max(0, part.value) / total) * 360 : 0;
    if (sweep <= 0) continue;
    const dim = selected != null && selected !== part.key;
    // Wedges are at most a half turn; a bigger part is drawn as two.
    for (let done = 0; done < sweep - 0.01; done += 180) {
      wedges.push({ key: `${part.key}${done}`, start: angle + done, sweep: Math.min(180, sweep - done), color: part.color, dim });
    }
    seams.push(angle);
    angle += sweep;
  }
  const hole = size - thickness * 2;

  return (
    <View style={{ width: size, height: size }} accessibilityRole="image">
      {total > 0 ? (
        wedges.map((w) => <Wedge key={w.key} size={size} start={w.start} sweep={w.sweep} color={w.color} dim={w.dim} />)
      ) : (
        <View style={[StyleSheet.absoluteFill, { borderRadius: size / 2, backgroundColor: GRID }]} />
      )}
      {/* 2px surface gaps between parts — whitespace separates them, not outlines. */}
      {seams.length > 1
        ? seams.map((deg) => (
            <View key={`g${deg}`} pointerEvents="none" style={[StyleSheet.absoluteFill, { transform: [{ rotate: `${deg}deg` }] }]}>
              <View style={{ position: 'absolute', left: size / 2 - 1, top: -1, width: 2, height: thickness + 2, backgroundColor: SURFACE }} />
            </View>
          ))
        : null}
      <View style={[styles.donutHole, { width: hole, height: hole, borderRadius: hole / 2, left: thickness, top: thickness }]}>{center}</View>
    </View>
  );
}

/** One row of a ranked list: name and figure on a line, the bar under the name (it keeps the
 * whole width on a phone). Bars share one scale, `max`, so lengths compare down the list. */
export function BarRow({
  rank,
  label,
  figure,
  detail,
  value,
  max,
  color = SERIES,
}: {
  rank?: number;
  label: string;
  figure: string;
  detail?: string;
  value: number;
  max: number;
  color?: string;
}) {
  const share = max > 0 ? Math.max(0, value) / max : 0;
  return (
    <View style={styles.barRow} accessible accessibilityLabel={`${rank ? `${rank}. ` : ''}${label}: ${figure}${detail ? `, ${detail}` : ''}`}>
      {rank != null ? (
        <View style={[styles.rank, rank === 1 && { backgroundColor: SERIES }]}>
          <Text style={[styles.rankText, rank === 1 && { color: '#FFFFFF' }]}>{rank}</Text>
        </View>
      ) : null}
      <View style={{ flex: 1, gap: 5 }}>
        <View style={styles.barHead}>
          <Text style={styles.barLabel} numberOfLines={1}>
            {label}
          </Text>
          <Text style={styles.barFigure}>{figure}</Text>
        </View>
        <View style={styles.barLane}>
          {share > 0 ? <View style={[styles.bar, { width: `${Math.max(1.5, share * 100)}%`, backgroundColor: color }]} /> : null}
        </View>
        {detail ? <Text style={styles.barDetail}>{detail}</Text> : null}
      </View>
    </View>
  );
}

/** A ratio against its whole: the fill on a lighter step of the same hue. */
export function Meter({ share, color = SERIES }: { share: number; color?: string }) {
  const clamped = Math.min(1, Math.max(0, share));
  return (
    <View style={styles.meterTrack}>
      {clamped > 0 ? <View style={[styles.meterFill, { width: `${Math.max(2, clamped * 100)}%`, backgroundColor: color }]} /> : null}
    </View>
  );
}

/** One whole split into a few parts, read at a glance: 28px blocks, share printed inside where it
 * fits, names in the legend under it. */
export function SegmentBar({ parts }: { parts: DonutPart[] }) {
  const [width, onLayout] = useWidth();
  const total = parts.reduce((sum, p) => sum + Math.max(0, p.value), 0);
  const shown = parts.filter((p) => p.value > 0);
  const gaps = Math.max(0, shown.length - 1) * 2;
  return (
    <View style={{ gap: 10 }}>
      <View style={styles.segmentBar} onLayout={onLayout}>
        {total > 0 && width > 0 ? (
          shown.map((p) => {
            const w = ((width - gaps) * p.value) / total;
            const pct = `${Math.round((p.value / total) * 100)}%`;
            return (
              <View key={p.key} style={[styles.segmentBlock, { width: w, backgroundColor: p.color }]}>
                {w >= pct.length * 8 + 14 ? <Text style={[styles.segmentText, { color: inkOn(p.color) }]}>{pct}</Text> : null}
              </View>
            );
          })
        ) : (
          <View style={[styles.segmentBlock, { flex: 1, backgroundColor: GRID }]} />
        )}
      </View>
      <View style={styles.legend}>
        {parts.map((p) => (
          <View key={p.key} style={styles.legendItem}>
            <View style={[styles.swatch, { backgroundColor: p.color }]} />
            <Text style={styles.legendText}>
              {p.label} · <Text style={{ fontFamily: fonts.semibold, color: INK }}>{p.value}</Text>
              {total > 0 ? ` (${Math.round((p.value / total) * 100)}%)` : ''}
            </Text>
          </View>
        ))}
      </View>
    </View>
  );
}

export function Swatch({ color }: { color: string }) {
  return <View style={[styles.swatch, { backgroundColor: color }]} />;
}

const styles = StyleSheet.create({
  readout: { flexDirection: 'row', alignItems: 'baseline', gap: 8, minHeight: 24 },
  readoutValue: { fontFamily: fonts.bold, fontSize: 18, letterSpacing: -0.3, color: INK },
  readoutLabel: { flexShrink: 1, fontFamily: fonts.regular, fontSize: 12.5, color: INK_2 },
  grid: { position: 'absolute', height: 1 },
  tick: { position: 'absolute', left: 0, textAlign: 'right', fontFamily: fonts.regular, fontSize: 10.5, color: INK_2, fontVariant: ['tabular-nums'] },
  xLabel: { position: 'absolute', bottom: 0, width: 52, textAlign: 'center', fontFamily: fonts.regular, fontSize: 10.5, color: INK_2 },
  crosshair: { position: 'absolute', width: 1, backgroundColor: '#B8B3CC' },
  segment: { position: 'absolute', height: 2, borderRadius: 1, backgroundColor: SERIES },
  joint: { position: 'absolute', width: 2, height: 2, borderRadius: 1, backgroundColor: SERIES },
  dot: { position: 'absolute', width: 12, height: 12, borderRadius: 6, borderWidth: 2, borderColor: SURFACE, backgroundColor: SERIES },
  donutHole: { position: 'absolute', backgroundColor: SURFACE, alignItems: 'center', justifyContent: 'center' },
  barRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, paddingVertical: 6 },
  rank: { width: 24, height: 24, borderRadius: 12, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center', marginTop: -2 },
  rankText: { fontFamily: fonts.bold, fontSize: 12, color: colors.accentForeground },
  barHead: { flexDirection: 'row', alignItems: 'baseline', gap: 8 },
  barLabel: { flex: 1, fontFamily: fonts.medium, fontSize: 13.5, color: INK },
  barFigure: { fontFamily: fonts.semibold, fontSize: 13.5, color: INK, fontVariant: ['tabular-nums'] },
  barDetail: { fontFamily: fonts.regular, fontSize: 11.5, color: INK_2 },
  barLane: { height: 8 },
  bar: { height: 8, borderTopRightRadius: 4, borderBottomRightRadius: 4 },
  meterTrack: { height: 10, borderRadius: 5, backgroundColor: TRACK, overflow: 'hidden' },
  meterFill: { height: 10, borderRadius: 5 },
  segmentBar: { flexDirection: 'row', gap: 2, height: 28 },
  segmentBlock: { height: 28, borderRadius: 4, justifyContent: 'center', paddingHorizontal: 7 },
  segmentText: { fontFamily: fonts.semibold, fontSize: 12 },
  legend: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 16, rowGap: 6 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  legendText: { fontFamily: fonts.regular, fontSize: 12.5, color: INK_2 },
  swatch: { width: 10, height: 10, borderRadius: 3 },
});
