import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { seriesMarkers, seriesViewFromYaw, uniqueSeriesViews } from '../src/series.ts';

test('series classifies only clear frontal and quarter views', () => {
  assert.deepEqual([-36, 0, 36, 17, -63, NaN].map(seriesViewFromYaw),
    ['quarter-left', 'frontal', 'quarter-right', null, null, null]);
});

test('series never resolves duplicate angles by file order', () => {
  assert.deepEqual(uniqueSeriesViews(['quarter-right', 'frontal', 'quarter-right']), [null, 'frontal', null]);
  assert.deepEqual(uniqueSeriesViews(['quarter-right', 'frontal', 'quarter-left']), ['quarter-right', 'frontal', 'quarter-left']);
  assert.equal(new Set(Object.values(seriesMarkers).flat()).size, 14);
});
