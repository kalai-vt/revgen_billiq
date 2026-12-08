import type { ThermalPaperSize } from '@/lib/printing/escpos';
import type { PrintAlign } from './printLayout';

/** A thermal ticket as a list of lines — the one model behind both the ESC/POS bytes sent to the
 * printer (`toEscPos`) and the on-screen preview (PrintPreview), so what the preview shows is
 * what the printer prints, column for column. */

/** normal = 1×; tall = double height (same columns — readable but no wider); big = double width
 * and height (half the columns). */
export type LineSize = 'normal' | 'tall' | 'big';
export type DocAlign = PrintAlign | 'right';

export type DocLine =
  | { kind: 'text'; text: string; align: DocAlign; bold?: boolean; size?: LineSize }
  | { kind: 'rule' }
  /** A pre-rendered ESC/POS bit image (logo, QR). `label` stands in for it on the preview. */
  | { kind: 'image'; command: string; label: string }
  | { kind: 'feed'; lines: number };

export interface PrintDocument {
  paper: ThermalPaperSize;
  /** Font B (narrow) instead of Font A. */
  smallFont: boolean;
  /** Characters per line at normal size. */
  columns: number;
  lines: DocLine[];
}

const COLUMNS: Record<ThermalPaperSize, { a: number; b: number }> = {
  '58mm': { a: 32, b: 42 },
  '80mm': { a: 48, b: 64 },
};

export function columnsFor(paper: ThermalPaperSize, smallFont: boolean): number {
  return smallFont ? COLUMNS[paper].b : COLUMNS[paper].a;
}

/** Columns available to a line of the given size. */
export function lineColumns(doc: Pick<PrintDocument, 'columns'>, size: LineSize = 'normal'): number {
  return size === 'big' ? Math.floor(doc.columns / 2) : doc.columns;
}

/** Word-wraps to `width`; a word longer than a line is split rather than cut off — a cook needs
 * the whole dish name. The first line gets `firstIndent`, continuation lines `indent`. */
export function wrap(text: string, width: number, indent = '', firstIndent = ''): string[] {
  const words = text.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  if (words.length === 0) return [''];
  const lines: string[] = [];
  let current = '';
  const limit = () => Math.max(1, lines.length === 0 ? width - firstIndent.length : width - indent.length);
  for (let word of words) {
    while (word.length > limit()) {
      // Hard-split an over-long word across lines.
      if (current) {
        lines.push(current);
        current = '';
      }
      lines.push(word.slice(0, limit()));
      word = word.slice(limit());
    }
    if (!word) continue;
    const next = current ? `${current} ${word}` : word;
    if (next.length > limit()) {
      lines.push(current);
      current = word;
    } else {
      current = next;
    }
  }
  if (current) lines.push(current);
  return lines.map((line, i) => (i === 0 ? `${firstIndent}${line}` : `${indent}${line}`));
}

/** `left .......... right` across the full width; a left side too long for both wraps above. */
export function twoColumns(left: string, right: string, width: number): string[] {
  if (left.length + right.length + 1 <= width) return [`${left}${' '.repeat(width - left.length - right.length)}${right}`];
  const head = wrap(left, width);
  const last = head[head.length - 1];
  if (last.length + right.length + 1 <= width) {
    head[head.length - 1] = `${last}${' '.repeat(width - last.length - right.length)}${right}`;
    return head;
  }
  return [...head, `${' '.repeat(Math.max(0, width - right.length))}${right}`];
}

const ESC = '\x1B';
const GS = '\x1D';

function alignCmd(a: DocAlign): string {
  return `${ESC}a${a === 'left' ? '\x00' : a === 'center' ? '\x01' : '\x02'}`;
}
function sizeCmd(size: LineSize): string {
  // GS ! n — high nibble width multiplier-1, low nibble height multiplier-1.
  return `${GS}!${size === 'big' ? '\x11' : size === 'tall' ? '\x01' : '\x00'}`;
}

/** ESC/POS command fragments for the document — the same string-fragment form the shared
 * `escposBytes.toBytes` turns into bytes. Ends with a short feed and a cut. */
export function toEscPos(doc: PrintDocument): string[] {
  const out: string[] = [`${ESC}@`, `${ESC}M${doc.smallFont ? '\x01' : '\x00'}`];
  for (const line of doc.lines) {
    switch (line.kind) {
      case 'text':
        out.push(alignCmd(line.align), `${ESC}E${line.bold ? '\x01' : '\x00'}`, sizeCmd(line.size ?? 'normal'), `${line.text}\n`);
        break;
      case 'rule':
        out.push(alignCmd('left'), `${ESC}E\x00`, sizeCmd('normal'), `${'-'.repeat(doc.columns)}\n`);
        break;
      case 'image':
        out.push(alignCmd('center'), line.command, '\n');
        break;
      case 'feed':
        out.push('\n'.repeat(line.lines));
        break;
    }
  }
  // Back to defaults before the cut, so the next job starts clean even on printers that keep
  // state between jobs; literal newlines rather than ESC d (see escpos.ts feed()).
  out.push(`${ESC}E\x00`, sizeCmd('normal'), `${ESC}M\x00`, '\n\n\n', `${GS}V\x01`);
  return out;
}

/** Helpers for building documents line by line. */
export class DocBuilder {
  readonly lines: DocLine[] = [];
  constructor(readonly doc: Pick<PrintDocument, 'columns'>) {}

  text(text: string, opts: { align?: DocAlign; bold?: boolean; size?: LineSize; indent?: string; firstIndent?: string } = {}): this {
    const size = opts.size ?? 'normal';
    for (const line of wrap(text, lineColumns(this.doc, size), opts.indent, opts.firstIndent)) {
      this.lines.push({ kind: 'text', text: line, align: opts.align ?? 'left', bold: opts.bold, size });
    }
    return this;
  }

  pair(left: string, right: string, opts: { bold?: boolean; size?: LineSize } = {}): this {
    const size = opts.size ?? 'normal';
    for (const line of twoColumns(left, right, lineColumns(this.doc, size))) {
      this.lines.push({ kind: 'text', text: line, align: 'left', bold: opts.bold, size });
    }
    return this;
  }

  /** A line already fitted to the width (kept as-is, leading spaces included). */
  line(text: string, opts: { bold?: boolean; size?: LineSize } = {}): this {
    const size = opts.size ?? 'normal';
    this.lines.push({ kind: 'text', text: text.slice(0, lineColumns(this.doc, size)), align: 'left', bold: opts.bold, size });
    return this;
  }

  rule(): this {
    this.lines.push({ kind: 'rule' });
    return this;
  }

  image(command: string, label: string): this {
    this.lines.push({ kind: 'image', command, label });
    return this;
  }

  feed(lines = 1): this {
    this.lines.push({ kind: 'feed', lines });
    return this;
  }
}
