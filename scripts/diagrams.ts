// Turns architecture diagram specs into SVGs styled like the site.
//
//   content/blog/system-design/diagrams/<name>.json  ->  public/blog/diagrams/<name>.svg
//
// Run with `npm run diagrams` (also runs before dev and build). Posts use them as
// ![Caption](/blog/diagrams/<name>.svg)
//
// Spec (all coordinates in px, origin top-left):
// {
//   "width": 960, "height": 420,               // optional, fitted to content otherwise
//   "groups": [{ "label": "Write path", "x": 20, "y": 20, "w": 400, "h": 200 }],
//   "nodes":  [{ "id": "api", "label": "Post Service\nstateless", "kind": "service",
//                "x": 300, "y": 120, "w": 160, "h": 64 }],          // w/h optional
//   "edges":  [{ "from": "client", "to": "api", "label": "POST /posts",
//                "dashed": false, "both": false, "via": [[x, y], ...] }],
//   "notes":  [{ "text": "fan-out on write", "x": 500, "y": 40 }]
// }
// kinds: client | service | gateway | db | cache | queue | blob | external | worker
// Label lines after the first are drawn smaller (use them for "stateless", "Postgres", ...).
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const srcDir = path.join(root, 'content/blog/system-design/diagrams');
const outDir = path.join(root, 'public/blog/diagrams');

type Kind = 'client' | 'service' | 'gateway' | 'db' | 'cache' | 'queue' | 'blob' | 'external' | 'worker';
interface Node { id: string; label: string; kind?: Kind; x: number; y: number; w?: number; h?: number }
interface Edge { from: string; to: string; label?: string; dashed?: boolean; both?: boolean; via?: [number, number][] }
interface Group { label: string; x: number; y: number; w: number; h: number }
interface Note { text: string; x: number; y: number }
interface Spec { width?: number; height?: number; nodes: Node[]; edges?: Edge[]; groups?: Group[]; notes?: Note[] }

const C = {
  bg: '#0c0c0e',
  grid: '#17171a',
  text: '#e4e4e7',
  sub: '#a1a1aa',
  line: '#71717a',
  signal: '#2dd4bf',
  surface: '#18181b',
};
const STYLE: Record<Kind, { stroke: string; fill: string; tag: string }> = {
  client: { stroke: '#a1a1aa', fill: '#18181b', tag: 'CLIENT' },
  service: { stroke: '#2dd4bf', fill: '#0f1f1d', tag: 'SERVICE' },
  gateway: { stroke: '#38bdf8', fill: '#0c1a22', tag: 'GATEWAY' },
  worker: { stroke: '#2dd4bf', fill: '#0f1f1d', tag: 'WORKER' },
  db: { stroke: '#a78bfa', fill: '#17132a', tag: 'DATABASE' },
  cache: { stroke: '#fbbf24', fill: '#221b0b', tag: 'CACHE' },
  queue: { stroke: '#f472b6', fill: '#22111b', tag: 'QUEUE' },
  blob: { stroke: '#a78bfa', fill: '#17132a', tag: 'BLOB STORE' },
  external: { stroke: '#71717a', fill: '#121214', tag: 'EXTERNAL' },
};
const FONT = "ui-monospace, SFMono-Regular, Menlo, Consolas, 'Liberation Mono', monospace";
const CHAR_W = 7.4; // ~12.5px monospace

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const sizeOf = (n: Node) => {
  const lines = n.label.split('\n');
  const longest = Math.max(...lines.map((l) => l.length), 8);
  return { w: n.w ?? Math.max(130, Math.round(longest * CHAR_W + 36) + (n.kind === 'queue' ? 34 : 0)), h: n.h ?? (lines.length > 1 ? 68 : 56) };
};

// Point where the segment from the box centre towards (tx, ty) leaves the box
const clip = (n: Node, tx: number, ty: number): [number, number] => {
  const { w, h } = sizeOf(n);
  const cx = n.x + w / 2, cy = n.y + h / 2;
  const dx = tx - cx, dy = ty - cy;
  if (dx === 0 && dy === 0) return [cx, cy];
  const pad = 4;
  const sx = dx === 0 ? Infinity : (w / 2 + pad) / Math.abs(dx);
  const sy = dy === 0 ? Infinity : (h / 2 + pad) / Math.abs(dy);
  const s = Math.min(sx, sy);
  return [cx + dx * s, cy + dy * s];
};

const centre = (n: Node): [number, number] => {
  const { w, h } = sizeOf(n);
  return [n.x + w / 2, n.y + h / 2];
};

const drawNode = (n: Node) => {
  const kind = n.kind ?? 'service';
  const st = STYLE[kind];
  const { w, h } = sizeOf(n);
  const [cx0] = centre(n);
  const cx = kind === 'queue' ? cx0 - 17 : cx0;
  const lines = n.label.split('\n');
  const parts: string[] = [];
  const dash = kind === 'external' ? ' stroke-dasharray="5 4"' : '';
  if (kind === 'db' || kind === 'blob') {
    const ry = 9;
    parts.push(
      `<path d="M${n.x} ${n.y + ry} v${h - 2 * ry} a${w / 2} ${ry} 0 0 0 ${w} 0 v${-(h - 2 * ry)}" fill="${st.fill}" stroke="${st.stroke}" stroke-width="1.5"/>`,
      `<ellipse cx="${cx}" cy="${n.y + ry}" rx="${w / 2}" ry="${ry}" fill="${st.fill}" stroke="${st.stroke}" stroke-width="1.5"/>`
    );
  } else if (kind === 'queue') {
    parts.push(`<rect x="${n.x}" y="${n.y}" width="${w}" height="${h}" rx="4" fill="${st.fill}" stroke="${st.stroke}" stroke-width="1.5"/>`);
    for (let i = 1; i <= 3; i++) {
      const x = n.x + w - 10 - i * 8;
      parts.push(`<line x1="${x}" y1="${n.y + 6}" x2="${x}" y2="${n.y + h - 6}" stroke="${st.stroke}" stroke-opacity="0.35" stroke-width="2"/>`);
    }
  } else {
    const rx = kind === 'client' ? 12 : 4;
    parts.push(`<rect x="${n.x}" y="${n.y}" width="${w}" height="${h}" rx="${rx}" fill="${st.fill}" stroke="${st.stroke}" stroke-width="1.5"${dash}/>`);
  }
  const top = kind === 'db' || kind === 'blob' ? n.y + 18 : n.y;
  const inner = h - (top - n.y);
  const lineH = 16;
  const firstY = top + inner / 2 - ((lines.length - 1) * lineH) / 2 + 4;
  lines.forEach((l, i) => {
    const y = firstY + i * lineH;
    parts.push(
      i === 0
        ? `<text x="${cx}" y="${y}" fill="${C.text}" font-size="13" font-weight="600" text-anchor="middle">${esc(l)}</text>`
        : `<text x="${cx}" y="${y}" fill="${C.sub}" font-size="11" text-anchor="middle">${esc(l)}</text>`
    );
  });
  parts.push(`<text x="${n.x + 6}" y="${n.y - 5}" fill="${st.stroke}" font-size="8.5" letter-spacing="1.2" opacity="0.8">${st.tag}</text>`);
  return parts.join('\n');
};

const drawEdge = (e: Edge, byId: Map<string, Node>) => {
  const a = byId.get(e.from), b = byId.get(e.to);
  if (!a || !b) throw new Error(`edge ${e.from} -> ${e.to}: unknown node`);
  const via = e.via ?? [];
  const firstTarget = via[0] ?? centre(b);
  const lastSource = via[via.length - 1] ?? centre(a);
  const pts: [number, number][] = [clip(a, ...firstTarget), ...via, clip(b, ...lastSource)];
  const d = pts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(' ');
  const out = [
    `<path d="${d}" fill="none" stroke="${C.line}" stroke-width="1.5"${e.dashed ? ' stroke-dasharray="6 5"' : ''} marker-end="url(#arrow)"${e.both ? ' marker-start="url(#arrow-start)"' : ''}/>`,
  ];
  if (e.label) {
    // label on the middle of the longest segment
    let best = 0, bi = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      const len = Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
      if (len > best) { best = len; bi = i; }
    }
    const mx = (pts[bi][0] + pts[bi + 1][0]) / 2, my = (pts[bi][1] + pts[bi + 1][1]) / 2;
    const lines = e.label.split('\n');
    const w = Math.max(...lines.map((l) => l.length)) * 6.6 + 12, h = lines.length * 14 + 6;
    out.push(`<rect x="${mx - w / 2}" y="${my - h / 2}" width="${w}" height="${h}" rx="3" fill="${C.bg}" stroke="${C.grid}"/>`);
    lines.forEach((l, i) =>
      out.push(`<text x="${mx}" y="${my - h / 2 + 14 + i * 14}" fill="${C.signal}" font-size="11" text-anchor="middle">${esc(l)}</text>`)
    );
  }
  return out.join('\n');
};

export const renderDiagram = (spec: Spec) => {
  const byId = new Map(spec.nodes.map((n) => [n.id, n]));
  if (byId.size !== spec.nodes.length) throw new Error('duplicate node id');
  let maxX = 0, maxY = 0;
  for (const n of spec.nodes) { const s = sizeOf(n); maxX = Math.max(maxX, n.x + s.w); maxY = Math.max(maxY, n.y + s.h); }
  for (const g of spec.groups ?? []) { maxX = Math.max(maxX, g.x + g.w); maxY = Math.max(maxY, g.y + g.h); }
  for (const t of spec.notes ?? []) { maxX = Math.max(maxX, t.x + t.text.length * 6.6); maxY = Math.max(maxY, t.y + 10); }
  const W = spec.width ?? maxX + 30, H = spec.height ?? maxY + 30;
  const groups = (spec.groups ?? []).map(
    (g) =>
      `<rect x="${g.x}" y="${g.y}" width="${g.w}" height="${g.h}" rx="8" fill="${C.surface}" fill-opacity="0.35" stroke="#3f3f46" stroke-dasharray="4 4"/>` +
      `<text x="${g.x + 12}" y="${g.y + 18}" fill="${C.sub}" font-size="10.5" letter-spacing="1.5">${esc(g.label.toUpperCase())}</text>`
  );
  const notes = (spec.notes ?? []).map(
    (t) => `<text x="${t.x}" y="${t.y}" fill="${C.sub}" font-size="11" font-style="italic">${esc(t.text)}</text>`
  );
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="${FONT}">
<defs>
<pattern id="grid" width="24" height="24" patternUnits="userSpaceOnUse"><path d="M24 0H0V24" fill="none" stroke="${C.grid}" stroke-width="1"/></pattern>
<marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L10 5L0 10z" fill="${C.line}"/></marker>
<marker id="arrow-start" viewBox="0 0 10 10" refX="1" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M10 0L0 5L10 10z" fill="${C.line}"/></marker>
</defs>
<rect width="100%" height="100%" fill="${C.bg}"/>
<rect width="100%" height="100%" fill="url(#grid)"/>
${groups.join('\n')}
${(spec.edges ?? []).map((e) => drawEdge(e, byId)).join('\n')}
${spec.nodes.map(drawNode).join('\n')}
${notes.join('\n')}
</svg>
`;
};

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  fs.mkdirSync(outDir, { recursive: true });
  const files = fs.existsSync(srcDir) ? fs.readdirSync(srcDir).filter((f) => f.endsWith('.json')) : [];
  for (const f of files) {
    const spec = JSON.parse(fs.readFileSync(path.join(srcDir, f), 'utf8')) as Spec;
    try {
      fs.writeFileSync(path.join(outDir, f.replace(/\.json$/, '.svg')), renderDiagram(spec));
    } catch (err) {
      throw new Error(`diagrams: ${f}: ${(err as Error).message}`);
    }
  }
  console.log(`diagrams: ${files.length} rendered`);
}
