import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import type { DocLine, PrintDocument } from '~/lib/printing/document';
import { colors, radius, shadow } from '~/theme';

/** Monospace glyphs are ~0.6 em wide; the strip's font size is solved so `columns` characters
 * fill it exactly, the way they fill the print head. */
const CHAR_WIDTH_EM = 0.6;
/** Printable width relative to the 80 mm strip (≈48 mm vs 72 mm of print head). */
const STRIP_SCALE = { '58mm': 0.68, '80mm': 1 } as const;

/** What the printer will print, drawn from the same PrintDocument the ESC/POS is generated from
 * — so line breaks, alignment, bold and double-size lines here are the ones on paper. */
export function PrintPreview({ doc, maxWidth = 380 }: { doc: PrintDocument; maxWidth?: number }) {
  const [available, setAvailable] = useState(0);
  const stripWidth = Math.min(available, maxWidth) * STRIP_SCALE[doc.paper];
  const inner = Math.max(0, stripWidth - 24);
  const fontSize = inner > 0 ? inner / (doc.columns * CHAR_WIDTH_EM) : 0;
  const lineHeight = fontSize * 1.3;

  return (
    <View style={styles.wrap} onLayout={(e) => setAvailable(e.nativeEvent.layout.width)}>
      {fontSize > 0 ? (
        <View style={[styles.paper, { width: stripWidth }]} accessibilityLabel={`Print preview, ${doc.paper} paper`}>
          {doc.lines.map((line, i) => (
            <PreviewLine key={i} line={line} columns={doc.columns} fontSize={fontSize} lineHeight={lineHeight} />
          ))}
          <View style={styles.tear} />
        </View>
      ) : null}
      <Text style={styles.caption}>
        {doc.paper === '58mm' ? '58 mm' : '80 mm'} · {doc.columns} characters per line{doc.smallFont ? ' (small font)' : ''}
      </Text>
    </View>
  );
}

function PreviewLine({ line, columns, fontSize, lineHeight }: { line: DocLine; columns: number; fontSize: number; lineHeight: number }) {
  switch (line.kind) {
    case 'rule':
      return (
        <Text style={[styles.mono, { fontSize, lineHeight }]} numberOfLines={1}>
          {'-'.repeat(columns)}
        </Text>
      );
    case 'feed':
      return <View style={{ height: lineHeight * line.lines }} />;
    case 'image': {
      const qr = line.label.startsWith('QR');
      return (
        <View style={[styles.image, qr ? { width: lineHeight * 6, height: lineHeight * 6 } : { height: lineHeight * 3, alignSelf: 'stretch' }]}>
          <MaterialCommunityIcons name={qr ? 'qrcode' : 'image-outline'} size={lineHeight * (qr ? 3 : 1.6)} color="#3F3F46" />
          <Text style={[styles.imageLabel, { fontSize: Math.max(9, fontSize * 0.85) }]} numberOfLines={1}>
            {line.label}
          </Text>
        </View>
      );
    }
    case 'text': {
      const size = line.size ?? 'normal';
      const textAlign = line.align === 'center' ? 'center' : line.align === 'right' ? 'right' : 'left';
      if (size === 'big') {
        return (
          <Text style={[styles.mono, { fontSize: fontSize * 2, lineHeight: lineHeight * 2, textAlign }, line.bold && styles.bold]} numberOfLines={1}>
            {line.text}
          </Text>
        );
      }
      if (size === 'tall') {
        // Double height, single width: stretch the glyphs vertically into a two-line slot.
        return (
          <View style={{ height: lineHeight * 2, justifyContent: 'center' }}>
            <Text
              style={[styles.mono, { fontSize, lineHeight, textAlign, transform: [{ scaleY: 2 }] }, line.bold && styles.bold]}
              numberOfLines={1}
            >
              {line.text}
            </Text>
          </View>
        );
      }
      return (
        <Text style={[styles.mono, { fontSize, lineHeight, textAlign }, line.bold && styles.bold]} numberOfLines={1}>
          {line.text}
        </Text>
      );
    }
  }
}

const styles = StyleSheet.create({
  wrap: { alignItems: 'center', gap: 8, width: '100%' },
  paper: {
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 12,
    paddingTop: 16,
    paddingBottom: 18,
    borderRadius: radius.sm,
    boxShadow: shadow.md,
    borderWidth: 1,
    borderColor: colors.edge,
  },
  mono: { fontFamily: 'monospace', color: '#18181B', includeFontPadding: false },
  bold: { fontWeight: '700' },
  image: {
    alignSelf: 'center',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    marginVertical: 4,
    borderRadius: 6,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: '#A1A1AA',
  },
  imageLabel: { fontFamily: 'monospace', color: '#52525B' },
  tear: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: 6,
    borderTopWidth: 1,
    borderStyle: 'dashed',
    borderColor: '#D4D4D8',
  },
  caption: { fontSize: 12, color: colors.mutedForeground },
});
