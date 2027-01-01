import { Image } from 'expo-image';
import { StyleSheet, View } from 'react-native';
import type { AssistChart } from '@/features/ai-assist/api';
import { AppText, Row } from '~/components/ui';
import { colors, radius, space } from '~/theme';

const palette = [colors.primary, '#9878FF', '#4E32B8', '#1E877A', '#C66811', '#2B6CE0'];
const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function chartImage(markup: string) {
  // The generated SVG contains ASCII markup, numbers and the fixed palette.
  // Build an image data URL without depending on the browser's btoa API.
  let encoded = '';
  for (let index = 0; index < markup.length; index += 3) {
    const first = markup.charCodeAt(index);
    const second = markup.charCodeAt(index + 1) || 0;
    const third = markup.charCodeAt(index + 2) || 0;
    encoded += alphabet[first >> 2] + alphabet[((first & 3) << 4) | (second >> 4)];
    encoded += index + 1 < markup.length ? alphabet[((second & 15) << 2) | (third >> 6)] : '=';
    encoded += index + 2 < markup.length ? alphabet[third & 63] : '=';
  }
  return `data:image/svg+xml;base64,${encoded}`;
}

function cartesian(values: number[], line: boolean) {
  const low = Math.min(0, ...values);
  const high = Math.max(0, ...values);
  const y = (value: number) => 128 - 112 * (value - low) / (high - low || 1);
  const step = 290 / values.length;
  const x = (index: number) => 15 + step * (index + 0.5);
  const axis = `<path d="M10 ${y(0)}H310" stroke="${colors.border}" stroke-width="2"/>`;
  if (line) {
    const coordinates = values.map((value, index) => `${x(index)},${y(value)}`).join(' ');
    const markers = values.map((value, index) => `<circle cx="${x(index)}" cy="${y(value)}" r="3.5" fill="${colors.primary}"/>`).join('');
    return `${axis}<polyline points="${coordinates}" fill="none" stroke="${colors.primary}" stroke-width="3" stroke-linejoin="round"/>${markers}`;
  }
  const width = Math.min(38, step * 0.65);
  return axis + values.map((value, index) => `<rect x="${x(index) - width / 2}" y="${Math.min(y(value), y(0))}" width="${width}" height="${Math.abs(y(0) - y(value))}" rx="2" fill="${palette[index % palette.length]}"/>`).join('');
}

function circular(values: number[], donut: boolean) {
  const sum = values.reduce((a, b) => a + b, 0);
  const radius = donut ? 49 : 32;
  const circumference = 2 * Math.PI * radius;
  let offset = 0;
  return values.map((value, index) => {
    const length = value / sum * circumference;
    const circle = `<circle cx="160" cy="72" r="${radius}" fill="none" stroke="${palette[index % palette.length]}" stroke-width="${donut ? 25 : 64}" stroke-dasharray="${length} ${circumference - length}" stroke-dashoffset="${-offset}" transform="rotate(-90 160 72)"/>`;
    offset += length;
    return value > 0 ? circle : '';
  }).join('');
}

export function AssistChartCard({ chart }: { chart: AssistChart }) {
  const points = chart.points.slice(0, 62).filter(({ value, label }) => typeof label === 'string' && Number.isFinite(value));
  if (!points.length) return null;
  const values = points.map(({ value }) => value);
  const radial = (chart.type === 'pie' || chart.type === 'donut') && values.every((value) => value >= 0) && values.some((value) => value > 0);
  const line = chart.type === 'line' && points.length > 1;
  const markup = radial ? circular(values, chart.type === 'donut') : cartesian(values, line);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="144" viewBox="0 0 320 144">${markup}</svg>`;
  const title = radial ? chart.type : line ? 'line' : 'bar';
  return <View style={styles.card}>
    <AppText variant="label">{chart.label}</AppText>
    <Image accessible accessibilityLabel={`${chart.label} ${title} chart`} cachePolicy="none"
      source={{ uri: chartImage(svg) }} style={styles.image} contentFit="contain" />
    {radial && <Row style={styles.legend}>
      {points.map(({ label, value }, index) => <Row key={index} style={styles.key}>
        <View style={[styles.dot, { backgroundColor: palette[index % palette.length] }]} />
        <AppText variant="caption">{label} · {value.toLocaleString()}</AppText>
      </Row>)}
    </Row>}
  </View>;
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, borderColor: colors.border, borderRadius: radius.lg, padding: space.md, gap: space.sm },
  image: { width: '100%', height: 144 },
  legend: { flexWrap: 'wrap', gap: space.sm },
  key: { gap: space.xs },
  dot: { width: 8, height: 8, borderRadius: 4 },
});
