import assert from 'node:assert/strict';
import { test } from 'node:test';
import { faceFraming, pairFraming } from '../src/framing.ts';

const horizontal = { width: 1200, height: 800 };
const vertical = { width: 800, height: 1200 };

test('only two landscape close-ups use the wider crop', () => {
  assert.equal(pairFraming('close', horizontal, horizontal, 'unknown', 'unknown').crop.aspect, 5 / 4);
  assert.equal(pairFraming('close', horizontal, vertical, 'unknown', 'unknown').crop.aspect, 4 / 5);
  assert.equal(pairFraming('wide', horizontal, horizontal, 'unknown', 'unknown').crop.aspect, 4 / 5);
});

test('framing evidence changes the strategy only when two photographs agree', () => {
  assert.deepEqual(pairFraming('close', vertical, vertical, 'whole', 'whole').plan, 'wide');
  assert.equal(pairFraming('wide', horizontal, horizontal, 'cropped', 'cropped').plan, 'close');
  assert.equal(pairFraming('close', vertical, vertical, 'whole', 'cropped').mismatch, true);
  assert.equal(pairFraming('close', vertical, vertical, 'whole', 'unknown').changed, false);
});

test('the absence of a reliably sized and complete face is not proof of a close-up', () => {
  assert.equal(faceFraming({ x: 200, y: 120, width: 400, height: 760 }, vertical), 'whole');
  assert.equal(faceFraming({ x: 160, y: -70, width: 470, height: 970 }, vertical), 'cropped');
  assert.equal(faceFraming({ x: 200, y: 10, width: 400, height: 760 }, vertical), 'unknown');
  assert.equal(faceFraming({ x: 200, y: 120, width: 110, height: 200 }, vertical), 'unknown');
});
