/**
 * A sankey laid out as a tree: every column drawn to one scale (the biggest column total fills the height, and
 * money in = money out keeps the others full too), nodes stacked top to bottom with a small fixed gap, and a node
 * with one parent starting level with that parent, after the siblings placed before it. Labels sit at each node's
 * middle, pushed down so two in a column are never closer than `labelGap`.
 *
 * Ported from the mockup's sankey_tree.py.
 */

export interface TreeColumnNode {
  id: string;
  minor: number;
}

export interface TreeLink {
  from: string;
  to: string;
  minor: number;
}

export interface TreeNodePlace {
  id: string;
  x: number;
  y: number;
  h: number;
  /** The label's middle. */
  labelY: number;
}

export interface TreeLayoutOptions {
  height: number;
  /** x runs from 0 to `width - nodeWidth`; by default x is the column's place from 0 to 1. */
  width?: number;
  nodeWidth?: number;
  gap?: number;
  labelGap?: number;
}

export function layoutTreeSankey(
  columns: readonly (readonly TreeColumnNode[])[],
  links: readonly TreeLink[],
  { height, width = 1, nodeWidth = 0, gap = 3, labelGap = 24 }: TreeLayoutOptions,
): { nodes: TreeNodePlace[] } {
  const into = new Map<string, number>();
  const out = new Map<string, number>();
  const parents = new Map<string, string[]>();
  for (const link of links) {
    out.set(link.from, (out.get(link.from) ?? 0) + link.minor);
    into.set(link.to, (into.get(link.to) ?? 0) + link.minor);
    parents.set(link.to, [...(parents.get(link.to) ?? []), link.from]);
  }
  const value = (node: TreeColumnNode) => Math.max(into.get(node.id) ?? 0, out.get(node.id) ?? 0, node.minor);
  const biggest = Math.max(0, ...columns.map((column) => column.reduce((sum, node) => sum + value(node), 0)));
  const scale = biggest > 0 ? height / biggest : 0;
  const lastColumn = Math.max(1, columns.length - 1);

  const placed = new Map<string, TreeNodePlace>();
  const nodes: TreeNodePlace[] = [];
  columns.forEach((column, c) => {
    const x = (c / lastColumn) * (width - nodeWidth);
    let cursor = 0;
    let lastLabel = -Infinity;
    const childCursor = new Map<string, number>();
    for (const node of column) {
      const h = value(node) * scale;
      const from = parents.get(node.id) ?? [];
      let y = cursor;
      if (c > 0 && from.length === 1) {
        const parent = from[0]!;
        y = Math.max(cursor, childCursor.get(parent) ?? placed.get(parent)?.y ?? 0);
        childCursor.set(parent, y + h + gap);
      }
      cursor = y + h + gap;
      const labelY = Math.max(y + h / 2, lastLabel + labelGap);
      lastLabel = labelY;
      const place = { id: node.id, x, y, h, labelY };
      placed.set(node.id, place);
      nodes.push(place);
    }
  });
  return { nodes };
}
