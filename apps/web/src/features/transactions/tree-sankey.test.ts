import { describe, expect, it } from 'vitest';
import { buildBusinessFlow } from './business-flow';
import { layoutTreeSankey, type TreeColumnNode, type TreeLink } from './tree-sankey';

const n = (id: string, minor: number): TreeColumnNode => ({ id, minor });

describe('layoutTreeSankey', () => {
  const columns = [[n('a', 600), n('b', 400)], [n('m', 1000)], [n('x', 700), n('y', 300)], [n('x1', 500), n('x2', 200), n('y1', 300)]];
  const links: TreeLink[] = [
    { from: 'a', to: 'm', minor: 600 },
    { from: 'b', to: 'm', minor: 400 },
    { from: 'm', to: 'x', minor: 700 },
    { from: 'm', to: 'y', minor: 300 },
    { from: 'x', to: 'x1', minor: 500 },
    { from: 'x', to: 'x2', minor: 200 },
    { from: 'y', to: 'y1', minor: 300 },
  ];

  it('uses one scale: the biggest column fills the height, each column stacked with the gap', () => {
    const { nodes } = layoutTreeSankey(columns, links, { height: 200, gap: 3 });
    const at = (id: string) => nodes.find((node) => node.id === id)!;
    expect(at('m')).toMatchObject({ y: 0, h: 200 });
    expect(at('a')).toMatchObject({ y: 0, h: 120 });
    expect(at('b')).toMatchObject({ y: 123, h: 80 });
    for (const column of columns) {
      const placed = column.map((c) => at(c.id));
      expect(placed.reduce((sum, p) => sum + p.h, 0)).toBeCloseTo(200);
      const last = placed[placed.length - 1]!;
      expect(last.y + last.h).toBeLessThanOrEqual(200 + 3 * (placed.length - 1) + 1e-9);
    }
  });

  it('starts each child level with its parent, after the siblings before it', () => {
    const { nodes } = layoutTreeSankey(columns, links, { height: 200, gap: 3 });
    const at = (id: string) => nodes.find((node) => node.id === id)!;
    expect(at('x').y).toBe(0);
    expect(at('y').y).toBe(143);
    expect(at('x1').y).toBe(0);
    expect(at('x2').y).toBe(103);
    // y1's parent y starts at 143, but x2 ends at 143 + 3 gap: the column cursor wins.
    expect(at('y1').y).toBe(146);
  });

  it('places x from 0 to width less the node width, one column apart', () => {
    const { nodes } = layoutTreeSankey(columns, links, { height: 200, width: 307, nodeWidth: 7 });
    expect(nodes.find((node) => node.id === 'a')!.x).toBe(0);
    expect(nodes.find((node) => node.id === 'm')!.x).toBe(100);
    expect(nodes.find((node) => node.id === 'x1')!.x).toBe(300);
  });

  it('pushes labels down so none in a column are closer than labelGap', () => {
    const tiny = [[n('p', 1000)], [n('c1', 10), n('c2', 10), n('c3', 980)]];
    const tinyLinks = [
      { from: 'p', to: 'c1', minor: 10 },
      { from: 'p', to: 'c2', minor: 10 },
      { from: 'p', to: 'c3', minor: 980 },
    ];
    const { nodes } = layoutTreeSankey(tiny, tinyLinks, { height: 100, gap: 3, labelGap: 24 });
    const at = (id: string) => nodes.find((node) => node.id === id)!;
    expect(at('c1').labelY).toBeCloseTo(0.5);
    // c2's middle is at 4.5: pushed down to 24 under c1.
    expect(at('c2').labelY).toBeCloseTo(24.5);
    // c3's middle (8 + 49 = 57) is already far enough.
    expect(at('c3').labelY).toBeCloseTo(57);
    expect(at('p').labelY).toBe(50);
  });

  it('lays out an empty month without dividing by nothing', () => {
    const { nodes } = layoutTreeSankey([[], [n('m', 0)], [], []], [], { height: 200 });
    expect(nodes).toEqual([{ id: 'm', x: expect.any(Number), y: 0, h: 0, labelY: 0 }]);
  });

  it('a business month: every column fills the height, every child at or below its parent, labels apart', () => {
    const flow = buildBusinessFlow(
      {
        income: [{ categoryId: 'i1', name: 'Product sales', colourKey: null, minor: 5_000_000, countsAs: null }],
        reimbursedMinor: 0,
        reimbursable: true,
        expenses: [
          { categoryId: 'c1', groupId: 'g1', groupName: 'Product cost', name: 'Stock', minor: 2_000_000, countsAs: 'cogs' },
          { categoryId: 'c2', groupId: 'g2', groupName: 'Marketing', name: 'Ads', minor: 900_000, countsAs: 'opex' },
          { categoryId: 'c3', groupId: 'g3', groupName: 'Place & running', name: 'Rent', minor: 600_000, countsAs: 'opex' },
          { categoryId: 'c4', groupId: 'g4', groupName: 'Taxes', name: 'Final tax', minor: 25_000, countsAs: 'tax' },
        ],
        clientMoney: { inMinor: 0, outMinor: 0 },
      },
      'IDR',
    );
    const gap = 3;
    const labelGap = 24;
    const { nodes } = layoutTreeSankey(flow.columns, flow.links, { height: 230, gap, labelGap });
    const at = (id: string) => nodes.find((node) => node.id === id)!;
    for (const column of flow.columns) {
      const placed = column.map((c) => at(c.id));
      expect(placed.reduce((sum, p) => sum + p.h, 0)).toBeCloseTo(230);
      for (let i = 1; i < placed.length; i++) expect(placed[i]!.labelY - placed[i - 1]!.labelY).toBeGreaterThanOrEqual(labelGap - 1e-9);
    }
    for (const link of flow.links) if (link.from !== 'middle' && link.to !== 'middle') expect(at(link.to).y).toBeGreaterThanOrEqual(at(link.from).y);
  });
});
