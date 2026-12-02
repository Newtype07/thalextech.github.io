import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Execute the component's handler with controlled clipboard completion and time.
// This checks success feedback without a browser or a real system clipboard.
const source = readFileSync(new URL('../../../lib/components/CopyChartButton.vue', import.meta.url), 'utf8')
  .split('<script setup>')[1].split('</script>')[0].replace(/^import .*;\n/gm, '');
const setup = new Function('ref', 'onBeforeUnmount', 'defineProps', 'defineEmits', 'copyRenderedChartToClipboard', 'setTimeout', 'clearTimeout',
  source + '\nreturn { copy, copied, busy, error };');
function mount(copyImage) {
  const events = [], timers = new Map();
  let unmount;
  const renderPng = () => {};
  const component = setup(value => ({ value }), callback => { unmount = callback; },
    () => ({ disabled: false, renderPng }), () => (...args) => events.push(args),
    copyImage, (callback, delay) => { const id = Symbol(); timers.set(id, { callback, delay }); return id; },
    id => timers.delete(id));
  return { ...component, events, timers, unmount: () => unmount(), renderPng };
}

test('camera check appears only after the clipboard confirms success, then resets after 1.2s', async () => {
  let confirm, received;
  const component = mount(renderPng => { received = renderPng; return new Promise(resolve => { confirm = resolve; }); });
  const pending = component.copy();
  assert.equal(received, component.renderPng);
  assert.equal(component.busy.value, true);
  assert.equal(component.copied.value, false);
  assert.equal(component.timers.size, 0);
  confirm();
  await pending;
  assert.equal(component.copied.value, true);
  assert.equal(component.busy.value, false);
  const timer = [...component.timers.values()][0];
  assert.equal(timer.delay, 1200);
  timer.callback();
  assert.equal(component.copied.value, false);
});

test('failed clipboard writes do not show a success check or start its timer', async () => {
  const error = new Error('Clipboard permission denied');
  const component = mount(() => Promise.reject(error));
  await component.copy();
  assert.equal(component.copied.value, false);
  assert.equal(component.busy.value, false);
  assert.equal(component.timers.size, 0);
  assert.equal(component.error.value, error.message);
  assert.deepEqual(component.events, [['error', error]]);
});

test('duplicate clicks are ignored while copying and unmount cancels pending success feedback', async () => {
  let confirm, calls = 0;
  const component = mount(() => { calls++; return new Promise(resolve => { confirm = resolve; }); });
  const pending = component.copy();
  await component.copy();
  assert.equal(calls, 1);
  component.unmount();
  confirm();
  await pending;
  assert.equal(component.copied.value, false);
  assert.equal(component.timers.size, 0);
});
