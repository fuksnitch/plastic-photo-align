import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { seriesMarkers, seriesViewFromYaw, uniqueSeriesViews } from '../src/series.ts';
import { matchLiveSeries, type LiveSetup, type LiveShot } from '../src/live-series.ts';

test('series classifies only clear frontal and quarter views', () => {
  assert.deepEqual([-36, 0, 36, 17, -63, NaN].map(seriesViewFromYaw),
    ['quarter-left', 'frontal', 'quarter-right', null, null, null]);
});

test('series never resolves duplicate angles by file order', () => {
  assert.deepEqual(uniqueSeriesViews(['quarter-right', 'frontal', 'quarter-right']), [null, 'frontal', null]);
  assert.deepEqual(uniqueSeriesViews(['quarter-right', 'frontal', 'quarter-left']), ['quarter-right', 'frontal', 'quarter-left']);
  assert.equal(new Set(Object.values(seriesMarkers).flat()).size, 16);
});

test('live matching keeps assigned shots and reports missing sides separately from unlabeled shots', () => {
  const setup: LiveSetup = { id: 'test', operation: 'rhinoplasty', plan: 'wide' };
  const file = new File([], 'synthetic.jpg');
  const shots: LiveShot[] = [
    { id: 'chosen', stage: 0, file, angle: 'basal', scanned: true, manualAngle: true, takenAt: 1, preferredAt: 0 },
    { id: 'latest-auto', stage: 0, file, angle: 'basal', scanned: true, takenAt: 2, preferredAt: 0 },
    { id: 'after', stage: 1, file, angle: 'basal', scanned: true, takenAt: 3, preferredAt: 0 },
    { id: 'unpaired', stage: 0, file, angle: 'superior', scanned: true, takenAt: 4, preferredAt: 0 },
    { id: 'unknown', stage: 1, file, angle: null, scanned: true, takenAt: 5, preferredAt: 0 },
  ];
  const result = matchLiveSeries(shots, setup);
  assert.equal(result.pairs[0].before.id, 'chosen');
  assert.equal(result.alternates, 1);
  assert.equal(result.missing, 2);
  assert.deepEqual(result.gaps, [{ view: 'superior', stage: 1 }]);
  assert.deepEqual(result.unknown, [0, 1]);
  shots[1].preferredAt = 10;
  assert.equal(matchLiveSeries(shots, setup).pairs[0].before.id, 'latest-auto');
});
