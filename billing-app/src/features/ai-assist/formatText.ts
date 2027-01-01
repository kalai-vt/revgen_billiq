export function assistTextParts(value: string) {
  return value.split(/(\*\*[^*]+\*\*)/g).filter(Boolean).map((part) => {
    const bold = part.startsWith('**') && part.endsWith('**');
    return { text: bold ? part.slice(2, -2) : part, bold };
  });
}

export function assistTextBlocks(value: string) {
  const blocks: { bullets: boolean; lines: string[] }[] = [];
  let block: (typeof blocks)[number] | undefined;
  for (const line of value.split('\n')) {
    if (!line.trim()) {
      block = undefined;
      continue;
    }
    const bullet = /^\s*[-*•]\s+/.exec(line);
    if (!block || block.bullets !== !!bullet) {
      block = { bullets: !!bullet, lines: [] };
      blocks.push(block);
    }
    block.lines.push(bullet ? line.slice(bullet[0].length) : line);
  }
  return blocks;
}
