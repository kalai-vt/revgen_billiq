import { memo } from 'react';
import { View, type ViewStyle } from 'react-native';
import type { TableStatus } from '@/features/restaurant/api';

/** Chair colours follow the table's status (the same reds/greens/ambers as the status badges), so
 * the floor reads at a glance; the table itself is always warm wood. */
const CHAIR: Record<TableStatus, { seat: string; back: string; leg: string }> = {
  available: { seat: '#34D399', back: '#10B981', leg: '#047857' },
  occupied: { seat: '#F87171', back: '#EF4444', leg: '#B91C1C' },
  reserved: { seat: '#FBBF24', back: '#F59E0B', leg: '#B45309' },
  billing: { seat: '#60A5FA', back: '#3B82F6', leg: '#1D4ED8' },
  cleaning: { seat: '#D4D4D4', back: '#A3A3A3', leg: '#737373' },
};

const W = 80;
const H = 56;

/** A small front-view dining table with two chairs and a plant, drawn with plain Views (sharp at
 * any density, no image assets or SVG dependency). `size` is the width in dp. */
export const TableIllustration = memo(function TableIllustration({ status, size = 80 }: { status: TableStatus; size?: number }) {
  const k = size / W;
  const chair = CHAIR[status];
  const box = (x: number, y: number, w: number, h: number, color: string, r = 0, extra?: ViewStyle): ViewStyle => ({
    position: 'absolute',
    left: x * k,
    top: y * k,
    width: w * k,
    height: h * k,
    borderRadius: r * k,
    backgroundColor: color,
    ...extra,
  });

  const chairParts = (x: number, flip: boolean) => {
    // x is the chair's outer edge; the back sits on the outside, the seat reaches toward the table.
    const backX = flip ? x - 6 : x;
    const seatX = flip ? x - 20 : x;
    return [
      <View key={`back${x}`} style={box(backX, 14, 6, 30, chair.back, 3)} />,
      <View key={`seat${x}`} style={box(seatX, 31, 20, 6, chair.seat, 2)} />,
      <View key={`l1${x}`} style={box(seatX + 2, 37, 3, 15, chair.leg, 1.5)} />,
      <View key={`l2${x}`} style={box(seatX + 15, 37, 3, 15, chair.leg, 1.5)} />,
    ];
  };

  return (
    <View style={{ width: W * k, height: H * k }} accessible={false} importantForAccessibility="no-hide-descendants">
      {/* floor shadow */}
      <View style={box(10, 50, 60, 6, 'rgba(36, 27, 94, 0.08)', 3)} />
      {chairParts(4, false)}
      {chairParts(76, true)}
      {/* pedestal and foot */}
      <View style={box(37.5, 30, 5, 18, '#8A5A2B', 1)} />
      <View style={box(29, 47, 22, 4, '#6B4423', 2)} />
      {/* table top: edge, then the lighter surface */}
      <View style={box(17, 25, 46, 9, '#C98B3E', 4.5)} />
      <View style={box(17, 23, 46, 8, '#EEC27F', 4)} />
      <View style={box(24, 24.5, 22, 2, 'rgba(255,255,255,0.45)', 1)} />
      {/* plant: pot and leaves */}
      <View style={box(36, 15, 8, 8, '#C2410C', 2)} />
      <View style={box(35, 13.5, 10, 2.5, '#9A3412', 1)} />
      <View style={box(32, 6, 8, 9, '#22C55E', 4.5)} />
      <View style={box(40, 6, 8, 9, '#16A34A', 4.5)} />
      <View style={box(36, 2, 8, 9, '#4ADE80', 4.5)} />
    </View>
  );
});
