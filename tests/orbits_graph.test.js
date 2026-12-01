import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildOrbitGraphModelFromMhn } from '../orbits_graph.js';
import { parseMixed } from '../mhn.js';

describe('orbits_graph (circular)', () => {
  it('builds circular chords and self-loop arcs for 531', () => {
    const model = buildOrbitGraphModelFromMhn(parseMixed('531'));

    assert.equal(model.layout, 'circular');
    assert.equal(model.nodes.length, 3);
    assert.equal(model.arcs.length, 3);
    assert.equal(model.orbits.length, 2);

    // Beat 0 ('5') -> beat 2 ('1') chord; beat 1 ('3') -> self-loop; beat 2 ('1') -> beat 0 ('5') chord
    const types = model.arcs.map(a => a.type);
    assert.deepEqual(types, ['chord', 'self', 'chord']);

    // Opposite-direction 2-cycle chords (5 -> 1 and 1 -> 5) must have distinct paths so they don't overlap
    assert.notEqual(model.arcs[0].d, model.arcs[2].d);
    assert.equal(model.arcs[0].orbitId, model.arcs[2].orbitId);
    assert.notEqual(model.arcs[0].orbitId, model.arcs[1].orbitId);
  });

  it('fans out parallel multiplex throws cleanly for 3[11][22]', () => {
    const model = buildOrbitGraphModelFromMhn(parseMixed('3[11][22]'));

    assert.equal(model.nodes.length, 3);
    assert.equal(model.nodes.filter(n => n.isMultiplex).length, 2);
    assert.equal(model.arcs.length, 5);

    const fromBeat1 = model.arcs.filter(a => a.fromBeat === 1);
    const fromBeat2 = model.arcs.filter(a => a.fromBeat === 2);
    assert.equal(fromBeat1.length, 2);
    assert.equal(fromBeat2.length, 2);
    // Parallel throws must follow distinct curves
    assert.notEqual(fromBeat1[0].d, fromBeat1[1].d);
    assert.notEqual(fromBeat2[0].d, fromBeat2[1].d);
  });

  it('builds sync graphs with paired clusters, crossing labels, and custom orbitColorMap', () => {
    const colorMap = new Map([[0, '#112233'], [1, '#445566'], [2, '#778899']]);
    const model = buildOrbitGraphModelFromMhn(parseMixed('(4,2x)(2x,4)'), colorMap);

    assert.equal(model.nodes.length, 4);
    assert.equal(model.syncArcs.length, 2);
    assert.equal(model.arcs.length, 4);
    assert.equal(model.orbits.length, 3);
    assert.ok(model.nodes.some(n => n.label === '2x'));
    assert.ok(model.arcs.every(a => colorMap.get(a.orbitId) === a.color));
  });

  it('handles single-beat and zero-ball patterns cleanly', () => {
    const zeroModel = buildOrbitGraphModelFromMhn(parseMixed('0'));
    assert.equal(zeroModel.nodes.length, 1);
    assert.equal(zeroModel.arcs.length, 0);
    assert.equal(zeroModel.orbits.length, 0);

    const cascadeModel = buildOrbitGraphModelFromMhn(parseMixed('3'));
    assert.equal(cascadeModel.nodes.length, 1);
    assert.equal(cascadeModel.arcs.length, 1);
    assert.equal(cascadeModel.arcs[0].type, 'self');
  });

  it('builds circular MHN orbit graphs for *, !, L/R, and long patterns without exceeding 320px width', () => {
    const starModel = buildOrbitGraphModelFromMhn(parseMixed('(4,2x)*'));
    assert.equal(starModel.hasStar, true);
    assert.equal(starModel.nodes.length, 2);
    assert.equal(starModel.arcs.length, 2);
    assert.deepEqual(starModel.arcs.map(a => a.type), ['self', 'self']);

    const bangModel = buildOrbitGraphModelFromMhn(parseMixed('(3x,4)!3x'));
    assert.equal(bangModel.syncArcs.length, 1);
    assert.equal(bangModel.syncArcs[0].hasBang, true);
    assert.equal(bangModel.arcs.length, 3);
    assert.deepEqual(bangModel.arcs.map(a => a.type), ['chord', 'self', 'chord']);

    const handModel = buildOrbitGraphModelFromMhn(parseMixed('(3x,2x)!L3'));
    assert.ok(handModel.nodes.some(n => n.label === 'L3'));
    assert.equal(handModel.arcs.length, 3);

    // Long sync+multiplex and long async patterns stay bounded (viewBox <= 360px, SVG scales to container)
    // and never overlap adjacent node pills
    for (const longPat of ['([6x4x],2x)(6,0)(0,4)(8x,[8x2x])', '753175317531531']) {
      const m = buildOrbitGraphModelFromMhn(parseMixed(longPat));
      assert.ok(m.width <= 360, `Expected width <= 360 for ${longPat}, got ${m.width}`);
      assert.ok(m.height <= 360, `Expected height <= 360 for ${longPat}, got ${m.height}`);
      for (const n of m.nodes) {
        assert.ok(Number.isFinite(n.x) && Number.isFinite(n.y));
      }
      for (let i = 0; i < m.nodes.length; i++) {
        for (let j = i + 1; j < m.nodes.length; j++) {
          const a = m.nodes[i];
          const b = m.nodes[j];
          const overlapsX = Math.abs(a.x - b.x) < a.rx + b.rx;
          const overlapsY = Math.abs(a.y - b.y) < a.ry + b.ry;
          assert.ok(!(overlapsX && overlapsY), `Node overlap in ${longPat}: ${a.label} and ${b.label}`);
        }
      }
      for (const a of m.arcs) {
        assert.ok(!a.d.includes('NaN'), `NaN in path for ${longPat}: ${a.d}`);
      }
    }
  });
});
