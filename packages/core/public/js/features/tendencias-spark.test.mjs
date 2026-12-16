import test from 'node:test';
import assert from 'node:assert/strict';
import { loadJsx } from './preact-view-test-helpers.mjs';

const { draw } = await loadJsx(import.meta.url, `import { mountOneTrendSparkChart } from './tendencias-spark.mjs';
  export function draw(Chart) { mountOneTrendSparkChart({ sk2: 'bh', fk2: 'Hb', labels2: ['1', '2'], values2: [11, 12], setsDesc2: [], ref: [12, 16] }, [], false, Chart); }`);

test('a row chart waits until the slide of the side pane is over before it draws itself again', () => {
  globalThis.document = { getElementById: () => ({}) };
  let config = null;
  draw(class { static getChart() { return null; } constructor(canvas, c) { config = c; } });
  assert.ok(config.options.resizeDelay >= 100, `resizeDelay: ${config.options.resizeDelay}`);
});

test('a row chart off the page ignores the update its own delay timer still fires', () => {
  globalThis.document = { getElementById: () => ({ isConnected: true }) };
  const made = [];
  class Chart {
    static getChart() { return null; }
    constructor(canvas) { this.canvas = canvas; made.push(this); }
    update() { return this.canvas.ownerDocument; } // like Chart.js: throws once the canvas is null
    destroy() { this.canvas = null; }
  }
  draw(Chart);
  assert.doesNotThrow(() => made[0].update(), 'on the page: runs');
  made[0].canvas.isConnected = false;
  assert.doesNotThrow(() => made[0].update(), 'canvas left the page');
  draw(Chart);
  assert.equal(made[0].canvas, null, 'replaced and destroyed');
  assert.doesNotThrow(() => made[0].update(), 'destroyed');
});
