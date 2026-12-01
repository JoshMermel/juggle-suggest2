import { decomposeMhnOrbits } from './orbits.js';
import { CURATED_PALETTE } from './colors.js';
import {
  LEFT,
  RIGHT,
  destCellForThrow,
  effectiveSwitchRepeat,
  formatMhnThrow,
} from './mhn.js';

// High-contrast default orbit colors (used if no external orbitColorMap is provided).
const DEFAULT_ORBIT_COLORS = CURATED_PALETTE;

// Distance from ellipse center (0,0) to boundary along unit vector (ux, uy).
function ellipseRadiusAlong(rx, ry, ux, uy) {
  const denom = Math.hypot(ux / rx, uy / ry);
  return denom > 1e-6 ? 1 / denom : Math.min(rx, ry);
}

// Pure layout builder for a circular juggling-graph SVG diagram (inspired by
// jbuckland.com/juggling-graph) directly from an MHN pattern:
// - Beats run clockwise from 12 o'clock around a periodic ring (no horizontal scrolling)
// - Sync pairs (L,R) cluster cleanly together; multiplex beats get light-blue pills
// - Throws between beats curve as smooth interior Bezier chords (opposite directions
//   and parallel multiplex throws fan apart so arrows never collide)
// - Self-throws loop cleanly outside the ring
export function buildOrbitGraphModelFromMhn(mhn, orbitColorMap = null, decomposed = null) {
  if (!mhn || mhn.period === 0 || !mhn.items || mhn.items.length === 0) {
    return {
      layout: 'circular',
      width: 160,
      height: 110,
      cx: 80,
      cy: 55,
      ringRadius: 0,
      nodes: [],
      syncArcs: [],
      arcs: [],
      orbits: [],
      tokens: [],
      hasStar: false,
    };
  }

  const { orbitSummaries, throwOrbitIds } = decomposed || decomposeMhnOrbits(mhn);
  const sr = effectiveSwitchRepeat(mhn);

  const colorForOrbit = (orbitId) => {
    if (orbitColorMap && orbitColorMap.has(orbitId)) {
      return orbitColorMap.get(orbitId);
    }
    return DEFAULT_ORBIT_COLORS[orbitId % DEFAULT_ORBIT_COLORS.length];
  };

  // Step 1: Collect chronological ring nodes from mhn.items.
  const nodes = [];
  const tokens = [];
  const syncPairs = [];
  const cellToNodeIdx = [new Array(mhn.period).fill(-1), new Array(mhn.period).fill(-1)];
  let pendingHandPrefix = '';
  let hasStar = false;

  const makeCellNode = (hand, beat, { forceMultiplex = false, handPrefix = '', syncGroup = -1, syncSide = null, hasBang = false } = {}) => {
    const rawThrows = mhn.cells[hand][beat] || [];
    const throws = rawThrows.length > 0 ? rawThrows : [{ value: 0, crosses: false }];
    const isZero = throws.length === 1 && throws[0].value === 0;
    const isMultiplex = !isZero && (forceMultiplex || throws.length > 1);

    let throwText;
    if (isZero) {
      throwText = '0';
    } else if (isMultiplex) {
      let inner = '';
      for (let j = 0; j < throws.length; j++) {
        const tStr = formatMhnThrow(throws[j]);
        if (j > 0 && tStr.startsWith('x')) {
          inner += ' ';
        }
        inner += tStr;
      }
      throwText = `[${inner}]`;
    } else {
      throwText = formatMhnThrow(throws[0]);
    }

    const label = `${handPrefix}${throwText}`;
    const orbitIds = [];
    const throwEntries = [];
    for (let j = 0; j < rawThrows.length; j++) {
      const thr = rawThrows[j];
      const oid = throwOrbitIds[hand][beat][j];
      if (thr.value > 0) {
        if (oid >= 0 && !orbitIds.includes(oid)) {
          orbitIds.push(oid);
        }
        throwEntries.push({
          throwIndex: j,
          value: thr.value,
          crosses: thr.crosses,
          orbitId: oid,
          text: formatMhnThrow(thr),
        });
      }
    }

    const idx = nodes.length;
    cellToNodeIdx[hand][beat] = idx;
    nodes.push({
      index: idx,
      hand,
      beatIndex: beat,
      label,
      throwText,
      handPrefix,
      isZero,
      isMultiplex,
      syncGroup,
      syncSide,
      hasBang,
      orbitIds,
      throws: throwEntries,
      angle: -Math.PI / 2,
      x: 0,
      y: 0,
      rx: 14,
      ry: 13,
    });
    return idx;
  };

  for (const item of mhn.items) {
    if (item.kind === 'hand') {
      pendingHandPrefix += item.text;
      tokens.push({ kind: 'punct', text: item.text });
    } else if (item.kind === 'star') {
      hasStar = true;
      tokens.push({ kind: 'punct', text: '*' });
    } else if (item.kind === 'async') {
      const isMultiplex = item.isMultiplex && (mhn.cells[item.hand][item.beat]?.length || 0) > 1;
      const idx = makeCellNode(item.hand, item.beat, {
        forceMultiplex: isMultiplex,
        handPrefix: pendingHandPrefix,
      });
      pendingHandPrefix = '';
      tokens.push({ kind: 'throw', text: nodes[idx].throwText, nodeIndex: idx });
    } else if (item.kind === 'sync') {
      const groupIdx = syncPairs.length;
      const prefix = pendingHandPrefix;
      pendingHandPrefix = '';
      tokens.push({ kind: 'punct', text: '(' });
      const leftIdx = makeCellNode(LEFT, item.beat, {
        handPrefix: prefix,
        syncGroup: groupIdx,
        syncSide: 'left',
      });
      tokens.push({ kind: 'throw', text: nodes[leftIdx].throwText, nodeIndex: leftIdx });
      tokens.push({ kind: 'punct', text: ',' });
      const rightIdx = makeCellNode(RIGHT, item.beat, {
        syncGroup: groupIdx,
        syncSide: 'right',
        hasBang: Boolean(item.hasBang),
      });
      tokens.push({ kind: 'throw', text: nodes[rightIdx].throwText, nodeIndex: rightIdx });
      tokens.push({ kind: 'punct', text: ')' });
      if (item.hasBang) {
        tokens.push({ kind: 'punct', text: '!' });
      }
      syncPairs.push({ groupIdx, leftIdx, rightIdx, hasBang: Boolean(item.hasBang) });
    }
  }

  const N = nodes.length;
  if (N === 0) {
    return {
      layout: 'circular',
      width: 160,
      height: 110,
      cx: 80,
      cy: 55,
      ringRadius: 0,
      nodes: [],
      syncArcs: [],
      arcs: [],
      orbits: [],
      tokens,
      hasStar,
    };
  }

  // Step 2: Pre-collect directed edges so we know max self-loop depth before sizing the viewBox.
  const rawEdges = [];
  const pairCounts = new Map();
  const dirPairs = new Set();
  let maxSelfCount = 0;

  for (const node of nodes) {
    for (const thr of node.throws) {
      const { hand: dh, beat: dt } = destCellForThrow(
        node.hand,
        node.beatIndex,
        thr.value,
        thr.crosses,
        mhn.period,
        sr
      );
      const toIdx = cellToNodeIdx[dh][dt];
      if (toIdx < 0) {
        continue;
      }
      const key = `${node.index}->${toIdx}`;
      const slot = pairCounts.get(key) || 0;
      pairCounts.set(key, slot + 1);
      dirPairs.add(key);
      if (toIdx === node.index && slot + 1 > maxSelfCount) {
        maxSelfCount = slot + 1;
      }

      rawEdges.push({
        fromIdx: node.index,
        toIdx,
        fromBeat: node.beatIndex,
        toBeat: dt,
        isSelf: toIdx === node.index,
        orbitId: thr.orbitId,
        color: colorForOrbit(thr.orbitId),
        label: thr.text,
        slot,
        key,
      });
    }
  }

  // Step 3: Compute adaptive ring geometry & node positions clockwise from 12 o'clock.
  const fontSize = N > 18 ? 11 : (N > 12 ? 12 : 13.5);
  const charW = fontSize * 0.62;
  let maxNodeRx = 14;
  let maxNodeRy = 13;
  for (const node of nodes) {
    const w = Math.max(24, node.label.length * charW + 12);
    node.rx = w / 2;
    node.ry = fontSize * 0.92;
    if (node.rx > maxNodeRx) maxNodeRx = node.rx;
    if (node.ry > maxNodeRy) maxNodeRy = node.ry;
  }

  // Build width-aware angular gaps between consecutive nodes so wide multiplex pills
  // like [6x4x] never overlap neighboring nodes, while sync (L,R) pairs stay visibly grouped.
  const syncLeftSet = new Set(syncPairs.map(p => p.leftIdx));
  const weights = new Array(N);
  for (let i = 0; i < N; i++) {
    const cur = nodes[i];
    const next = nodes[(i + 1) % N];
    const pad = syncLeftSet.has(i) ? 14 : 24;
    weights[i] = cur.rx + next.rx + pad;
  }
  const totalWeight = weights.reduce((a, b) => a + b, 0);
  const maxSelfReach = maxSelfCount > 0 ? (26 + (maxSelfCount - 1) * 11) : 14;
  const outerPad = Math.max(maxNodeRx + maxSelfReach, maxNodeRy + maxSelfReach, 42);

  let width, height, cx, cy, ringRadius;
  if (N === 1) {
    const loopExtra = maxSelfCount > 0 ? (maxSelfReach + 16) : 28;
    width = Math.max(160, Math.round((maxNodeRx + maxSelfReach + 18) * 2));
    height = Math.max(112, Math.round(maxNodeRy * 2 + loopExtra + 34));
    cx = width / 2;
    cy = height - maxNodeRy - 22;
    ringRadius = 0;
    nodes[0].angle = -Math.PI / 2;
    nodes[0].x = cx;
    nodes[0].y = cy;
  } else if (N === 2) {
    ringRadius = Math.max(54, (nodes[0].rx + nodes[1].rx + 32) / 2);
    width = Math.round((ringRadius + outerPad) * 2);
    height = Math.max(170, Math.round((maxNodeRy + Math.max(maxSelfReach, 34) + 28) * 2));
    cx = width / 2;
    cy = height / 2;
    nodes[0].angle = Math.PI;
    nodes[1].angle = 0;
    nodes[0].x = cx - ringRadius;
    nodes[0].y = cy;
    nodes[1].x = cx + ringRadius;
    nodes[1].y = cy;
  } else {
    // Size the internal viewBox directly from the required circumference (CSS scales cleanly to <= 320px).
    ringRadius = Math.max(66, totalWeight / (2 * Math.PI));
    const size = Math.round((ringRadius + outerPad) * 2);
    width = size;
    height = size;
    cx = width / 2;
    cy = height / 2;

    let cum = 0;
    const startAngle = (syncPairs.length > 0 && syncPairs[0].leftIdx === 0)
      ? -Math.PI / 2 - (weights[0] / totalWeight) * Math.PI
      : -Math.PI / 2;
    for (let i = 0; i < N; i++) {
      const angle = startAngle + (cum / totalWeight) * 2 * Math.PI;
      nodes[i].angle = angle;
      nodes[i].x = cx + ringRadius * Math.cos(angle);
      nodes[i].y = cy + ringRadius * Math.sin(angle);
      cum += weights[i];
    }
  }

  // Step 4: Build subtle connecting arcs behind sync pairs (L, R).
  const syncArcs = syncPairs.map((pair) => {
    const a = nodes[pair.leftIdx];
    const b = nodes[pair.rightIdx];
    const midAngle = Math.atan2((a.y + b.y) / 2 - cy, (a.x + b.x) / 2 - cx);
    const badgeR = ringRadius + Math.max(a.ry, b.ry) + 12;
    return {
      groupIdx: pair.groupIdx,
      leftIdx: pair.leftIdx,
      rightIdx: pair.rightIdx,
      x1: a.x,
      y1: a.y,
      x2: b.x,
      y2: b.y,
      hasBang: pair.hasBang,
      bangX: cx + badgeR * Math.cos(midAngle),
      bangY: cy + badgeR * Math.sin(midAngle),
    };
  });

  // Step 5: Compute SVG paths for self-loops (outside ring) and chords (strictly inside ring).
  const arcs = rawEdges.map((edge) => {
    const totalParallel = pairCounts.get(edge.key) || 1;
    const from = nodes[edge.fromIdx];
    const to = nodes[edge.toIdx];

    if (edge.isSelf) {
      let rxDir, ryDir;
      if (N === 1) {
        rxDir = 0;
        ryDir = -1;
      } else {
        const dx = from.x - cx;
        const dy = from.y - cy;
        const len = Math.hypot(dx, dy) || 1;
        rxDir = dx / len;
        ryDir = dy / len;
      }
      const txDir = -ryDir;
      const tyDir = rxDir;

      const baseRim = ellipseRadiusAlong(from.rx, from.ry, rxDir, ryDir);
      const spread = 6 + edge.slot * 2.5;
      const loopHeight = 22 + edge.slot * 10;
      const loopWidth = 15 + edge.slot * 5;

      const sx = from.x + rxDir * (baseRim - 1) - txDir * spread;
      const sy = from.y + ryDir * (baseRim - 1) - tyDir * spread;
      const ex = from.x + rxDir * (baseRim + 2) + txDir * spread;
      const ey = from.y + ryDir * (baseRim + 2) + tyDir * spread;

      const c1x = from.x + rxDir * (baseRim + loopHeight) - txDir * loopWidth;
      const c1y = from.y + ryDir * (baseRim + loopHeight) - tyDir * loopWidth;
      const c2x = from.x + rxDir * (baseRim + loopHeight) + txDir * loopWidth;
      const c2y = from.y + ryDir * (baseRim + loopHeight) + tyDir * loopWidth;

      return {
        type: 'self',
        fromIdx: edge.fromIdx,
        toIdx: edge.toIdx,
        fromBeat: edge.fromBeat,
        toBeat: edge.toBeat,
        orbitId: edge.orbitId,
        color: edge.color,
        label: edge.label,
        d: `M ${sx.toFixed(1)} ${sy.toFixed(1)} C ${c1x.toFixed(1)} ${c1y.toFixed(1)}, ${c2x.toFixed(1)} ${c2y.toFixed(1)}, ${ex.toFixed(1)} ${ey.toFixed(1)}`,
      };
    }

    // Directed chord from `from` to `to`
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const dist = Math.hypot(dx, dy) || 1;
    const mx = (from.x + to.x) / 2;
    const my = (from.y + to.y) / 2;

    // Right-hand perpendicular normal to directed edge from -> to
    const nx = -dy / dist;
    const ny = dx / dist;

    const hasReverse = dirPairs.has(`${edge.toIdx}->${edge.fromIdx}`);
    const toCenterX = cx - mx;
    const toCenterY = cy - my;
    const centerDist = Math.hypot(toCenterX, toCenterY);

    let qx, qy;
    if (N === 2 || centerDist < 12) {
      // 2-node or near-diameter chord: bow cleanly to the right-hand side of directed edge
      // (so opposite directions form a symmetric lens through the open interior).
      const parallelOffset = (edge.slot - (totalParallel - 1) / 2) * 16;
      const bow = (hasReverse || N === 2 ? Math.min(34, Math.max(18, dist * 0.24)) : 18) + parallelOffset;
      qx = mx + nx * bow;
      qy = my + ny * bow;
    } else {
      // Non-diameter chord on N >= 3: ALWAYS pull strictly INWARD toward the ring center
      // so chords never bow outward across intermediate nodes on the perimeter!
      const inUx = toCenterX / centerDist;
      const inUy = toCenterY / centerDist;

      // Minimum inward displacement for the Bezier control point so the curve midpoint
      // clears intermediate node pills on the ring.
      const safeRadius = Math.max(0, ringRadius - Math.max(maxNodeRx * 0.85, maxNodeRy) - 10);
      const minMidShift = Math.max(0, centerDist - safeRadius);
      const baseShift = Math.max(centerDist * 0.42, minMidShift * 2.1, 18);

      // Separate opposite-direction 2-cycles by nesting one deeper inside than the other
      // (clockwise short arc outer-interior, counter-clockwise inner-interior).
      let shift = baseShift;
      if (hasReverse) {
        const isClockwiseEdge = (nx * inUx + ny * inUy) > 0;
        shift = isClockwiseEdge ? Math.max(baseShift, minMidShift * 2.0 + 10) : (baseShift + 26);
      }

      // Fan parallel multiplex throws further inward so they nest cleanly without touching outer nodes.
      if (totalParallel > 1) {
        shift += edge.slot * 16;
      }

      // Cap shift so chords don't overshoot past the opposite side of the ring.
      const maxShift = centerDist + ringRadius * 0.45;
      shift = Math.min(shift, maxShift);

      qx = mx + inUx * shift;
      qy = my + inUy * shift;
    }

    // Trim start and end points to node ellipse boundaries so arrows never hide behind labels
    const sDx = qx - from.x;
    const sDy = qy - from.y;
    const sLen = Math.hypot(sDx, sDy) || 1;
    const sUx = sDx / sLen;
    const sUy = sDy / sLen;
    const sOff = ellipseRadiusAlong(from.rx, from.ry, sUx, sUy) + 1.5;

    const eDx = qx - to.x;
    const eDy = qy - to.y;
    const eLen = Math.hypot(eDx, eDy) || 1;
    const eUx = eDx / eLen;
    const eUy = eDy / eLen;
    const eOff = ellipseRadiusAlong(to.rx, to.ry, eUx, eUy) + 3.5;

    const sx = from.x + sUx * sOff;
    const sy = from.y + sUy * sOff;
    const ex = to.x + eUx * eOff;
    const ey = to.y + eUy * eOff;

    return {
      type: 'chord',
      fromIdx: edge.fromIdx,
      toIdx: edge.toIdx,
      fromBeat: edge.fromBeat,
      toBeat: edge.toBeat,
      orbitId: edge.orbitId,
      color: edge.color,
      label: edge.label,
      d: `M ${sx.toFixed(1)} ${sy.toFixed(1)} Q ${qx.toFixed(1)} ${qy.toFixed(1)} ${ex.toFixed(1)} ${ey.toFixed(1)}`,
    };
  });

  const orbits = orbitSummaries.map(summary => ({
    id: summary.id,
    balls: summary.balls,
    color: colorForOrbit(summary.id),
    labels: summary.throws.map(formatMhnThrow),
  }));

  return {
    layout: 'circular',
    width,
    height,
    cx,
    cy,
    ringRadius,
    fontSize,
    nodes,
    syncArcs,
    arcs,
    orbits,
    tokens,
    hasStar,
  };
}

const SVG_NS = 'http://www.w3.org/2000/svg';

function svgEl(tag, attrs = {}) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, String(v));
  }
  return el;
}

// Renders the circular juggling-graph SVG into `container` with hover-to-highlight orbits.
export function renderOrbitGraph(container, model) {
  if (!container) {
    return;
  }

  if (!model || model.nodes.length === 0) {
    container.replaceChildren();
    return;
  }

  const wrapper = document.createElement('div');
  wrapper.className = 'orbits-graph-wrap';

  const svg = svgEl('svg', {
    viewBox: `0 0 ${model.width} ${model.height}`,
    width: model.width,
    height: model.height,
    class: 'orbits-svg',
    role: 'img',
    'aria-label': 'Circular siteswap orbits graph',
  });

  // Directional arrowheads per unique orbit color
  const defs = svgEl('defs');
  const colorToMarkerId = new Map();
  let markerCounter = 0;
  for (const arc of model.arcs) {
    if (!colorToMarkerId.has(arc.color)) {
      const markerId = `arrow-${markerCounter++}`;
      colorToMarkerId.set(arc.color, markerId);
      const marker = svgEl('marker', {
        id: markerId,
        viewBox: '0 0 10 8',
        refX: '8.5',
        refY: '4',
        markerWidth: '8.5',
        markerHeight: '7',
        orient: 'auto',
        markerUnits: 'userSpaceOnUse',
      });
      marker.appendChild(svgEl('path', {
        d: 'M 0 1 L 10 4 L 0 7 L 2.5 4 Z',
        fill: arc.color,
      }));
      defs.appendChild(marker);
    }
  }
  svg.appendChild(defs);

  // Subtle background clock ring for N >= 3
  if (model.ringRadius > 0 && model.nodes.length >= 3) {
    svg.appendChild(svgEl('circle', {
      cx: model.cx,
      cy: model.cy,
      r: model.ringRadius,
      fill: 'none',
      stroke: '#e8e8e8',
      'stroke-width': '1.2',
      'stroke-dasharray': '3 4',
    }));
  }

  // Subtle connectors grouping sync (L,R) pairs
  if (model.syncArcs.length > 0) {
    const syncGroup = svgEl('g', { class: 'orbits-sync-links' });
    for (const sa of model.syncArcs) {
      syncGroup.appendChild(svgEl('line', {
        x1: sa.x1.toFixed(1),
        y1: sa.y1.toFixed(1),
        x2: sa.x2.toFixed(1),
        y2: sa.y2.toFixed(1),
        stroke: '#c8c8c8',
        'stroke-width': '6',
        'stroke-linecap': 'round',
      }));
      if (sa.hasBang) {
        const bangEl = svgEl('text', {
          x: sa.bangX.toFixed(1),
          y: (sa.bangY + 4).toFixed(1),
          'text-anchor': 'middle',
          class: 'orbit-token-punct',
        });
        bangEl.textContent = '!';
        syncGroup.appendChild(bangEl);
      }
    }
    svg.appendChild(syncGroup);
  }

  // Directed orbit arcs (rendered below node pills so labels always stay crisp)
  const arcGroup = svgEl('g', { class: 'orbits-arcs' });
  const arcElements = [];
  for (const arc of model.arcs) {
    const markerId = colorToMarkerId.get(arc.color);
    const path = svgEl('path', {
      d: arc.d,
      fill: 'none',
      stroke: arc.color,
      'stroke-width': '1.7',
      'marker-end': `url(#${markerId})`,
      class: 'orbit-arc',
    });
    path.dataset.orbitId = String(arc.orbitId);
    arcGroup.appendChild(path);
    arcElements.push(path);
  }
  svg.appendChild(arcGroup);

  // Beat nodes around the ring
  const nodeGroup = svgEl('g', { class: 'orbits-nodes' });
  const nodeElements = [];
  for (const node of model.nodes) {
    const g = svgEl('g', { class: 'orbit-node' });
    g.dataset.orbitIds = node.orbitIds.join(',');

    const pillW = node.rx * 2;
    const pillH = node.ry * 2;
    const isStart = node.index === 0;
    const fill = node.isMultiplex ? '#d4ebf2' : '#f4f4f4';
    const stroke = isStart ? '#555' : (node.isMultiplex ? '#8fbcd0' : '#ccc');

    g.appendChild(svgEl('rect', {
      x: (node.x - node.rx).toFixed(1),
      y: (node.y - node.ry).toFixed(1),
      width: pillW.toFixed(1),
      height: pillH.toFixed(1),
      rx: Math.min(node.ry, 11).toFixed(1),
      fill,
      stroke,
      'stroke-width': isStart ? '1.6' : '1',
    }));

    const textEl = svgEl('text', {
      x: node.x.toFixed(1),
      y: (node.y + model.fontSize * 0.35).toFixed(1),
      'text-anchor': 'middle',
      class: node.isZero ? 'orbit-token-punct' : 'orbit-token-throw',
      'font-size': `${model.fontSize}px`,
    });
    textEl.textContent = node.label;
    g.appendChild(textEl);

    nodeGroup.appendChild(g);
    nodeElements.push(g);
  }
  svg.appendChild(nodeGroup);

  // Subtle '*' badge in corner when explicit switch-repeat is active
  if (model.hasStar) {
    const starEl = svgEl('text', {
      x: (model.width - 12).toFixed(1),
      y: '18',
      'text-anchor': 'end',
      class: 'orbit-token-punct',
    });
    starEl.textContent = '*';
    svg.appendChild(starEl);
  }

  wrapper.appendChild(svg);

  // Hover any arc or beat node to highlight its orbit cycle(s)
  const highlightOrbits = (activeSet) => {
    for (const el of arcElements) {
      const match = activeSet === null || activeSet.has(el.dataset.orbitId);
      el.classList.toggle('is-dimmed', !match);
      el.classList.toggle('is-highlighted', activeSet !== null && match);
    }
    for (const el of nodeElements) {
      const ids = el.dataset.orbitIds ? el.dataset.orbitIds.split(',') : [];
      const match = activeSet === null || ids.some(id => activeSet.has(id));
      el.classList.toggle('is-dimmed', !match);
    }
  };

  for (const el of arcElements) {
    el.addEventListener('mouseenter', () => highlightOrbits(new Set([el.dataset.orbitId])));
    el.addEventListener('mouseleave', () => highlightOrbits(null));
  }
  for (const el of nodeElements) {
    const ids = el.dataset.orbitIds ? el.dataset.orbitIds.split(',').filter(Boolean) : [];
    if (ids.length > 0) {
      el.addEventListener('mouseenter', () => highlightOrbits(new Set(ids)));
      el.addEventListener('mouseleave', () => highlightOrbits(null));
    }
  }

  container.replaceChildren(wrapper);
}
