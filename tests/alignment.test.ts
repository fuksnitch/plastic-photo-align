import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { covers, identity, initialCrop, invert, map, solve, type Anchors } from '../src/alignment.ts';
import { faceAlignment, rhinoplastyFrontal as profile } from '../src/profile.ts';
import { fitForehead, matchFace, type Detection } from '../src/face-alignment.ts';

const size = { width: 800, height: 800 };
const source: Anchors = [{ x: 160, y: 330 }, { x: 420, y: 365 }];
const minimum = profile.minAnchorDistance;

test('recovers a known rotation, scale and translation from corresponding anchors', () => {
  const expected = { a: 1.1, b: 0.2, tx: 74, ty: -100 };
  const destination: Anchors = [map(expected, source[0]!), map(expected, source[1]!)];
  const actual = solve(destination, source, size, size, minimum);
  assert.ok(actual);
  for (const key of ['a', 'b', 'tx', 'ty'] as const) {
    assert.ok(Math.abs(actual[key] - expected[key]) < 1e-9, key);
  }
  const sample = { x: 355, y: 490 };
  const roundTrip = map(invert(actual), map(actual, sample));
  assert.ok(Math.hypot(sample.x - roundTrip.x, sample.y - roundTrip.y) < 1e-9);
});

test('rejects missing, coincident, too close, swapped and out-of-bounds anchors', () => {
  const invalid: Anchors[] = [
    [null, source[1]], [source[0], source[0]], [source[0], { x: 161, y: 331 }],
    [source[1], source[0]], [{ x: -1, y: 30 }, source[1]], [{ x: NaN, y: 50 }, source[1]],
  ];
  for (const anchors of invalid) {
    assert.equal(solve(source, anchors, size, size, minimum), null);
    assert.equal(solve(anchors, source, size, size, minimum), null);
  }
});

test('fits a 4:5 crop inside both pictures, checking rotated corners', () => {
  const after = { a: 0.96, b: 0.18, tx: 60, ty: -40 };
  const face = { x: 210, y: 190, width: 350, height: 430 };
  // HTMLCanvasElement dimensions are inherited, not enumerable instance fields.
  const canvasSize = Object.create({ get width() { return 800; }, get height() { return 800; } });
  const crop = initialCrop(canvasSize, canvasSize, after, profile.crop.aspect, face, profile.crop.facePadding);
  assert.ok(covers(size, identity, crop));
  assert.ok(covers(size, after, crop));
  assert.equal(crop.width / crop.height, 0.8);
  assert.ok(crop.x < face.x && crop.y < face.y);
  assert.ok(crop.x + crop.width > face.x + face.width && crop.y + crop.height > face.y + face.height);
  assert.equal(covers(size, after, { x: 0, y: 0, width: 640, height: 800 }), false);
});

test('labeled anchors support vertical placement and reject swapped correspondence', () => {
  const anchors: Anchors = [{ x: 360, y: 120 }, { x: 360, y: 510 }];
  const transform = { a: 1.07, b: -0.15, tx: 30, ty: 15 };
  const moved: Anchors = [map(transform, anchors[0]!), map(transform, anchors[1]!)];
  const result = solve(moved, anchors, size, size, minimum, 'labeled');
  assert.ok(result);
  for (const key of ['a', 'b', 'tx', 'ty'] as const) {
    assert.ok(Math.abs(result[key] - transform[key]) < 1e-9, key);
  }
  assert.equal(solve(moved, [anchors[1], anchors[0]], size, size, minimum, 'labeled'), null);
});

test('upper-face fitting recovers a known similarity and rejects inconsistent forehead geometry', () => {
  const source = [{ x: 120, y: 170 }, { x: 160, y: 140 }, { x: 210, y: 130 },
    { x: 260, y: 140 }, { x: 300, y: 170 }];
  const transform = { a: 1.05, b: -0.07, tx: 28, ty: 15 };
  const target = source.map(p => map(transform, p));
  const result = fitForehead(target, source);
  assert.ok(result);
  for (const key of ['a', 'b', 'tx', 'ty'] as const) {
    assert.ok(Math.abs(result[key] - transform[key]) < 1e-9, key);
  }
  target[2].y += 60;
  assert.equal(fitForehead(target, source), null);
  assert.equal(fitForehead([...source].reverse(), source), null);
});

test('eyelid alignment uses the forehead and rejects otherwise usable eye-corner anchors on their own', () => {
  const forehead = [{ x: 180, y: 290 }, { x: 220, y: 245 }, { x: 280, y: 230 },
    { x: 340, y: 245 }, { x: 380, y: 290 }];
  const after: Detection = {
    eyes: { anchors: source, yaw: 0 }, forehead: { points: forehead, yaw: 0 },
    face: { x: 125, y: 170, width: 350, height: 450 }, framing: 'whole', yaw: 0, relit: false,
  };
  const before: Detection = {
    ...after, forehead: { points: forehead.map(({ x, y }) => ({ x: x + 24, y })), yaw: 0 },
  };
  const alignment = faceAlignment('blepharoplasty', 'frontal')!;
  const match = matchFace(before, after, size, size, alignment);
  assert.equal(match?.kind, 'forehead');
  assert.equal(match?.transform.tx, 24);
  assert.equal(matchFace({ ...before, forehead: null }, after, size, size, alignment), null);
});
