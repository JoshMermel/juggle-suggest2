import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { maxThrowMhn, maxLandingsMhn, decomposeMhnOrbits, Pos } from '../orbits.js';
import { parseMixed } from '../mhn.js';
import { palette, recolorByOrbit, recolorRandomly, setMhn, getOrbitColors } from '../anim.js';

describe('orbits', () => {
  it('computes maxThrowMhn for async and sync patterns', () => {
    assert.equal(maxThrowMhn(parseMixed('531')), 5);
    assert.equal(maxThrowMhn(parseMixed('(4,2x)(2x,4)')), 4);
    assert.equal(maxThrowMhn(parseMixed('(6x,4)(4,6x)')), 6);
  });

  it('splits 531 into 3 balls across 2 orbits ([5,1] and [3])', () => {
    const { orbits } = decomposeMhnOrbits(parseMixed('531'));
    assert.equal(orbits.length, 3);
    assert.equal(new Set(orbits.map(o => o.id)).size, 2);
  });

  it('splits 441 into 3 balls in 1 orbit ([4,4,1])', () => {
    const { orbits } = decomposeMhnOrbits(parseMixed('441'));
    assert.equal(orbits.length, 3);
    assert.equal(new Set(orbits.map(o => o.id)).size, 1);
  });

  it('splits 42 into 3 balls across 2 orbits', () => {
    const { orbits } = decomposeMhnOrbits(parseMixed('42'));
    assert.equal(orbits.length, 3);
    assert.equal(new Set(orbits.map(o => o.id)).size, 2);
  });

  it('does not mutate caller MHN in decomposeMhnOrbits', () => {
    const mhn = parseMixed('531');
    const snapshot = JSON.stringify(mhn.cells);
    decomposeMhnOrbits(mhn);
    assert.equal(JSON.stringify(mhn.cells), snapshot);
  });

  it('skips 0 throws inside multiplexes (e.g. 3[30])', () => {
    const { orbits } = decomposeMhnOrbits(parseMixed('3[30]'));
    assert.equal(orbits.length, 3);
    for (const orbit of orbits) {
      assert.ok(orbit.steps.every(s => s.toss > 0), 'Found 0 throw in orbit');
    }
  });

  it('returns 0 orbits for all-zero patterns', () => {
    assert.equal(decomposeMhnOrbits(parseMixed('0')).orbits.length, 0);
    assert.equal(decomposeMhnOrbits(parseMixed('(0,0)')).orbits.length, 0);
  });

  it('initializes maxLandingsMhn entries to numeric 0 on empty beats', () => {
    const landings = maxLandingsMhn(parseMixed('504'));
    for (const row of landings) {
      for (const val of row) {
        assert.equal(typeof val, 'number');
      }
    }
    assert.equal(landings[0][1] + landings[1][1], 0);
  });

  it('computes Pos without throwing across time range', () => {
    const { orbits } = decomposeMhnOrbits(parseMixed('(4,2x)(2x,4)'));
    assert.equal(orbits.length, 3);
    for (const orbit of orbits) {
      for (let t = 0; t < 20; t += 0.37) {
        const pos = Pos(orbit, t);
        assert.ok(pos.time >= 0 && pos.time < pos.toss);
      }
    }
  });

  it('keeps orbit colors deterministic and does not mutate global palette when recoloring', () => {
    const originalPalette = [...palette];
    setMhn(parseMixed('531'), true);
    const firstColors = getOrbitColors();
    setMhn(parseMixed('531'), true);
    const secondColors = getOrbitColors();
    assert.deepEqual([...firstColors.entries()], [...secondColors.entries()]);

    recolorByOrbit();
    recolorRandomly();
    assert.deepEqual(palette, originalPalette);
  });
});
