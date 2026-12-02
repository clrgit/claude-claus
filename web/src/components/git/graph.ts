// Lays out a commit graph (topo-ordered commits) into lanes, one row per commit.

export interface GraphCommit {
  sha: string;
  parents: string[];
}

export interface Edge {
  from: number; // lane at the top/middle of the row
  to: number; // lane at the bottom/middle of the row
  kind: 'pass' | 'in' | 'out'; // pass: straight through; in: top → node; out: node → bottom
}

export interface GraphRow {
  lane: number;
  edges: Edge[];
  width: number; // lanes in use on this row
}

export function layoutGraph(commits: GraphCommit[]): GraphRow[] {
  const lanes: (string | null)[] = [];
  const rows: GraphRow[] = [];
  const known = new Set(commits.map((c) => c.sha));

  for (const c of commits) {
    const edges: Edge[] = [];
    let lane = lanes.indexOf(c.sha);
    const hadChild = lane >= 0;
    if (lane < 0) {
      lane = lanes.indexOf(null);
      if (lane < 0) lane = lanes.push(null) - 1;
    }

    // Lanes passing through or converging into this commit.
    for (let i = 0; i < lanes.length; i++) {
      if (lanes[i] === null) continue;
      if (lanes[i] === c.sha) {
        edges.push({ from: i, to: lane, kind: 'in' });
        if (i !== lane) lanes[i] = null;
      } else edges.push({ from: i, to: i, kind: 'pass' });
    }
    if (!hadChild) lanes[lane] = c.sha;

    // Parents: first parent continues this lane; others get existing or new lanes.
    const parents = c.parents.filter((p) => known.has(p));
    lanes[lane] = parents[0] ?? null;
    if (parents[0]) edges.push({ from: lane, to: lane, kind: 'out' });
    for (const p of parents.slice(1)) {
      let pl = lanes.indexOf(p);
      if (pl < 0) {
        pl = lanes.indexOf(null);
        if (pl < 0) pl = lanes.push(null) - 1;
        lanes[pl] = p;
      }
      edges.push({ from: lane, to: pl, kind: 'out' });
    }
    // If the first parent is already tracked by another lane, merge into it.
    if (parents[0]) {
      const other = lanes.findIndex((x, i) => x === parents[0] && i !== lane);
      if (other >= 0 && other < lane) {
        lanes[lane] = null;
        edges[edges.length - parents.length] = { from: lane, to: other, kind: 'out' };
      }
    }
    while (lanes.length && lanes[lanes.length - 1] === null) lanes.pop();
    const width = Math.max(lanes.length, lane + 1, ...edges.map((e) => Math.max(e.from, e.to) + 1));
    rows.push({ lane, edges, width });
  }
  return rows;
}

export const LANE_COLORS = ['#d97757', '#60a5fa', '#4ade80', '#c084fc', '#facc15', '#f472b6', '#22d3ee', '#fb923c'];
