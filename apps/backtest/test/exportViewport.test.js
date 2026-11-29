import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const source = readFileSync(new URL('../src/lib/exportViewport.js', import.meta.url), 'utf8')
  .replace(/^import .*;\n/gm, '').replace('export async function', 'async function');
function captureEnvironment(failure) {
  const calls = {};
  const page = {};
  const canvas = { getContext: () => ({
    fillRect() {}, drawImage: (...args) => { calls.draw = args; },
  }) };
  const document = { body: {scrollWidth:1440, scrollHeight:2400}, fonts:{ready:Promise.resolve()}, createElement: () => canvas };
  const window = {innerWidth:1440, innerHeight:900, scrollX:0, scrollY:600};
  const toCanvas = async (element, options) => {
    calls.render = {element, options};
    if (failure) throw failure;
    return page;
  };
  const exportChartToPng = options => {
    calls.export = options;
    options.onBlob?.('png');
  };
  const capture = new Function('toCanvas', 'exportChartToPng', 'document', 'window', 'getComputedStyle', source + '\nreturn exportViewportToPng;')(
    toCanvas, exportChartToPng, document, window, () => ({backgroundColor:'#090b0e'}),
  );
  return {capture, calls, canvas, page, document};
}

test('viewport capture preserves whitespace and crops at the current scroll position', async () => {
  const {capture, calls, canvas, page, document} = captureEnvironment();
  let copied;
  await capture({filename:'sweep.png', onBlob:blob => {copied=blob;}});
  assert.equal(calls.render.element, document.body);
  assert.equal(canvas.width, 2880);
  assert.equal(canvas.height, 1800);
  assert.deepEqual(calls.draw, [page, -0, -1200]);
  assert.equal(calls.export.padding, 0);
  assert.equal(calls.export.scale, 1);
  assert.equal(calls.export.filename, 'sweep.png');
  assert.equal(copied, 'png');
});

test('viewport rendering errors reach the clipboard/download error handler', async () => {
  const cause = new Error('Image could not render');
  const {capture, calls} = captureEnvironment(cause);
  let reported;
  await capture({onError:error => {reported=error;}});
  assert.equal(reported, cause);
  assert.equal(calls.export, undefined);
});
