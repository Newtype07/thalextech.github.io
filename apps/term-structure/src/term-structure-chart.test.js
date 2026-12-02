import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parse, compileScript } from "@vue/compiler-sfc";
import { Window } from "happy-dom";
import { buildTermSnapshots } from "./term-snapshots.js";

test("sparse history renders selected stages, separates labels and preserves missing interval gaps", async () => {
  const directory = await mkdtemp(fileURLToPath(new URL("../.chart-test-", import.meta.url)));
  const window = new Window({ url: "http://localhost/" });
  // Deliberately tall text bounds ensure spacing uses measurement, not just
  // the nominal font size (fonts and export renderers can differ).
  Object.defineProperty(window.SVGGraphicsElement.prototype, "getBBox", {
    configurable: true,
    value: () => ({ x: 0, y: -11, width: 40, height: 22 }),
  });
  const originals = new Map();
  for (const key of ["window", "document", "Node", "Element", "HTMLElement", "SVGElement"]) {
    originals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, value: key === "window" ? window : window[key] });
  }
  let app;
  try {
    const filename = fileURLToPath(new URL("./components/TermStructureChart.vue", import.meta.url));
    const { descriptor } = parse(await readFile(filename, "utf8"));
    let { content } = compileScript(descriptor, { id: "chart-test", inlineTemplate: true });
    content = content.replace(/from\s+(["'])(\.[^"']+)\1/g,
      (_, quote, dependency) => `from ${JSON.stringify(pathToFileURL(resolve(dirname(filename), dependency)).href)}`);
    const output = resolve(directory, "chart.mjs");
    await writeFile(output, content);
    const { default: Chart } = await import(pathToFileURL(output).href);
    const { createApp, h, reactive, nextTick } = await import("vue");
    const end = 500000 * 3600;
    const expiries = [end + 86400, end + 7 * 86400, end + 28 * 86400];
    // Identical front values force label collisions; the missing middle maturity
    // must connect in IV and stay a gap in forward vol.
    const history = Array.from({ length: 29 }, (_, day) => [
      { ts: end - day * 86400, expiry: expiries[0], iv: 0.5 },
      { ts: end - day * 86400, expiry: expiries[2], iv: 0.55 + day / 1000 },
    ]).flat();
    const state = reactive({
      current: [], expiries, history, chartStyle: "lines", view: "iv", asset: "BTC",
      historyWindow: { from: end - 28 * 86400, end },
      sliceLabel: "ATM", snapshotResolution: "monthly",
      snapshots: buildTermSnapshots(history, expiries, end, "monthly"),
    });
    const root = window.document.createElement("div");
    window.document.body.append(root);
    app = createApp({ render: () => h(Chart, state) });
    app.mount(root);
    const curves = () => [...root.querySelectorAll(".snapshot-curve")];
    const labels = () => [...root.querySelectorAll(".snapshot-labels text")];
    assert.equal(curves().length, 29);
    assert.equal(root.querySelectorAll(".snapshot-highlight").length, 5);
    assert.equal(curves().at(-1).getAttribute("data-timestamp"), String(end));
    assert.equal(curves().at(-1).getAttribute("opacity"), "1");
    assert.ok(Number(curves()[0].getAttribute("opacity")) < 0.1);
    assert.deepEqual(labels().map(label => label.firstChild.textContent).sort(), ["1d ago", "1w ago", "2w ago", "4w ago", "today"]);
    const ys = labels().map(label => Number(label.getAttribute("y"))).sort((a, b) => a - b);
    const axisLabel = root.querySelector(".expiry-ticks text");
    assert.ok(labels().every(label => Number(label.getAttribute("font-size")) < Number(axisLabel.getAttribute("font-size"))),
      "lookback labels are smaller than axis labels");
    assert.ok(ys.every((y, index) => !index || y - ys[index - 1] >= 28), "measured text bounds retain six pixels of clearance");
    assert.ok(ys[0] - 11 >= 48 && ys.at(-1) + 11 <= 556, "label bounds stay within the plot");
    assert.ok((ys[0] + ys.at(-1)) / 2 <= Number(curves().at(-1).querySelector("circle").getAttribute("cy")),
      "labels near the bottom move upward to remain inside the plot");
    assert.ok(root.querySelectorAll(".snapshot-labels path").length > 0);
    assert.deepEqual([...root.querySelectorAll(".iv-value")].map(label => label.textContent), ["50.0%", "55.0%"]);
    const path = () => curves().at(-1).querySelector("path").getAttribute("d");
    assert.equal((path().match(/M/g) || []).length, 1);
    state.view = "forward";
    await nextTick();
    assert.equal((path().match(/M/g) || []).length, 2, "forward gaps are not joined");
    state.snapshots = buildTermSnapshots(history.filter(point => point.ts === end - 2 * 86400), expiries, end, "monthly");
    await nextTick();
    assert.equal(labels().length, 0, "history with no selected stages needs no labels");
    state.snapshots = buildTermSnapshots([history[0]], expiries, end, "monthly");
    await nextTick();
    assert.match(path(), /h6$/, "isolated observations stay visible");
    state.chartStyle = "scatter";
    state.current = [{ expiry: expiries[2], iv: 0.6 }];
    state.realized = [{ expiry: expiries[2], iv: 0.48 }];
    await nextTick();
    const cloud = root.querySelector(".history-cloud");
    assert.equal(cloud.querySelectorAll("circle").length, history.length);
    const dots = [...cloud.querySelectorAll("circle")];
    for (const [index, color, alpha] of [[0, "rgb(38, 50, 63)", 0.20],
      [28, "rgb(111, 159, 216)", 0.38], [56, "rgb(255, 255, 255)", 0.56]]) {
      for (const dot of dots.slice(index, index + 2)) {
        assert.equal(dot.getAttribute("fill"), color);
        assert.equal(Number(dot.getAttribute("fill-opacity")), alpha);
      }
    }
    const expiryAxisY = Number(root.querySelector(".expiry-ticks").getAttribute("transform").match(/,(\d+)\)/)[1]);
    assert.ok(dots.every(dot => Number(dot.getAttribute("cy")) <= expiryAxisY - 18));
    state.historyWindow = { from: end - 28 * 86400, end: end + 28 * 86400 };
    await nextTick();
    assert.equal(dots.at(-1).getAttribute("fill"), "rgb(111, 159, 216)",
      "the regrouped window recolors existing dots without changing the observations");
    assert.deepEqual([...root.querySelectorAll(".curve-endpoints text")].map(node => node.textContent),
      ["Forward vol 60.0%", "RV 48.0%"]);
    assert.equal(root.querySelectorAll(".vol-ticks .domain, .expiry-ticks .domain").length, 0,
      "sparse context ticks have no axis spines");
    state.chartStyle = "lines";
    await nextTick();
    assert.equal(root.querySelector(".history-cloud"), null);
    state.chartStyle = "scatter";
    await nextTick();
    assert.equal(root.querySelector(".history-cloud"), cloud, "returning to Scatter retains its cached history");

    const ticks = () => [...root.querySelectorAll(".vol-ticks .tick")]
      .map(tick => [tick.textContent, tick.getAttribute("transform")]);
    const lineTicks = ticks();
    state.history = [...history,
      { expiry: expiries[0], ts: end + 1, iv: 0.95 },
      { expiry: expiries[1], ts: end + 1, iv: 0.21 },
    ];
    await nextTick();
    assert.deepEqual(ticks(), lineTicks, "historical outliers do not move the scale fitted to IV and RV");
    assert.equal(cloud.querySelectorAll("circle").length, history.length, "only in-range observations are shown");
    assert.equal(cloud.querySelector("path"), null, "off-scale observations leave no edge markers");
    state.current = [];
    state.realized = [];
    await nextTick();
    assert.equal(cloud.querySelectorAll("circle").length, history.length + 2, "history is fully shown while both curves are absent");

    Object.defineProperty(root.querySelector(".chart-scroll"), "clientWidth", { value: 390 });
    state.view = "iv";
    state.expiries = Array.from({ length: 10 }, (_, index) => end + (index + 1) * 86400);
    state.history = [];
    state.realized = [];
    state.current = state.expiries.map((expiry, index) => ({ expiry, iv: 0.5 + index / 100 }));
    await nextTick();
    assert.equal(root.querySelectorAll(".iv-value").length, 10, "every quoted expiry keeps its IV value on narrow screens");
    assert.ok(root.querySelectorAll(".expiry-ticks text").length < 10, "date ticks remain sparse independently of IV values");
    assert.ok(Number(root.querySelector("svg").getAttribute("viewBox").split(" ")[2]) > 390);
  } finally {
    app?.unmount();
    window.happyDOM.abort();
    for (const [key, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
    await rm(directory, { recursive: true, force: true });
  }
});
