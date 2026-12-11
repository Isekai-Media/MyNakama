// The re-film (harness only): the library assets a take's page asked for. The blink did not show in the takes
// and the page's telemetry said nothing, so the take records each library asset request and how it ended.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { libraryAssetLine } from './lib/assets.mjs';

const daemon = 'http://127.0.0.1:55811/api/avatar/library/asset?rel=';

test('a library asset request is named with its path and how it ended (the face atlases among them)', () => {
  assert.equal(libraryAssetLine(`${daemon}props%2Fd3%2Fface/d3-blink-half-basecolor.png`, 200), 'film: library asset props/d3/face/d3-blink-half-basecolor.png → 200');
  assert.equal(libraryAssetLine(`${daemon}props%2Fd3%2Fface%2Fd3-blink-closed-basecolor.png`, 404), 'film: library asset props/d3/face/d3-blink-closed-basecolor.png → 404');
  assert.equal(libraryAssetLine(`${daemon}props/d3/face/d3-blink-closed-basecolor.png`, 'net::ERR_FAILED'), 'film: library asset props/d3/face/d3-blink-closed-basecolor.png → failed (net::ERR_FAILED)');
  assert.equal(libraryAssetLine(`${daemon}props%2Fd3%2Fprop.glb`, 200), 'film: library asset props/d3/prop.glb → 200');
});

test('anything else is not a library asset (null)', () => {
  assert.equal(libraryAssetLine('http://127.0.0.1:55812/assets/index-Duqi-i2J.js', 200), null);
  assert.equal(libraryAssetLine('http://127.0.0.1:55811/api/avatar/library/worlds', 200), null);
  assert.equal(libraryAssetLine('not a url', 200), null);
});
