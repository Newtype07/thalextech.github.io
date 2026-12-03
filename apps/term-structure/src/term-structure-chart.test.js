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
    const expiryAxisY = Number(root.querySelector(".expiry-ticks").getAttribute("transform").match(/,(\d+)\)/)[1]);
    const clearsExpiryAxis = dot => Number(dot.getAttribute("cy")) + Number(dot.getAttribute("r")) <= expiryAxisY - 40;
    assert.ok([...root.querySelectorAll(".snapshot-curve circle")].every(clearsExpiryAxis),
      "snapshot points clear the expiry axis");
    assert.ok(labels().every(label => Number(label.getAttribute("font-size")) < Number(axisLabel.getAttribute("font-size"))),
      "lookback labels are smaller than axis labels");
    assert.ok(ys.every((y, index) => !index || y - ys[index - 1] >= 28), "measured text bounds retain six pixels of clearance");
    assert.ok(ys[0] - 11 >= 48 && ys.at(-1) + 11 <= expiryAxisY - 42, "label bounds stay within the plot");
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
    assert.equal(root.querySelector(".snapshot-off-scale"), null, "unhighlighted history sets the scale when no stages are available");
    const host = root.querySelector(".chart-scroll");
    Object.defineProperties(host, {
      clientWidth: { configurable: true, value: 1920 },
      clientHeight: { configurable: true, value: 1000 },
    });
    state.view = "iv";
    state.snapshots = [
      { ts: end - 3600, ageIndex: 1, points: [
        { expiry: expiries[0], iv: 1.125 }, { expiry: expiries[2], iv: 0.42 },
      ] },
      { ts: end, ageIndex: 0, highlightLabel: "today", points: [
        { expiry: expiries[0], iv: 0.742 }, { expiry: expiries[2], iv: 0.474 },
      ] },
    ];
    await nextTick();
    const largeAxis = [...root.querySelectorAll(".vol-ticks .tick")];
    const largeTicks = largeAxis.map(tick => Number.parseFloat(tick.textContent));
    assert.ok(largeTicks.length >= 4, `large snapshot charts show enough ticks, got ${largeTicks.join(", ")}`);
    assert.ok(largeTicks[0] <= 50 && largeTicks.at(-1) === 100, "historical IV uses a 100% ceiling for the spike");
    assert.equal(largeAxis.at(-1).getAttribute("transform"), "translate(0,48.5)", "100% aligns with the top edge");
    const latestDots = [...curves().at(-1).querySelectorAll("circle")];
    const [highY, lowY] = latestDots.map(dot => Number(dot.getAttribute("cy")));
    assert.ok(lowY - highY > 0.4 * (1000 - 44 - 42 - 48), "the highlighted curve still has room to breathe");
    assert.ok([...root.querySelectorAll(".iv-value")].every((label, index) => {
      const dot = latestDots[index];
      return Number(label.getAttribute("x")) > Number(dot.getAttribute("cx")) &&
        Number(dot.getAttribute("cy")) - Number(label.getAttribute("y")) >= 15;
    }), "snapshot values sit slightly right of and above their dots");
    const clip = root.querySelector("clipPath");
    assert.equal(root.querySelector(".snapshot-curves").getAttribute("clip-path"), `url(#${clip.id})`);
    assert.equal(root.querySelector(".snapshot-off-scale text").textContent, "↑ IV up to 112.5% (off scale)");
    assert.ok(largeAxis.every(tick => Number(tick.querySelector("line").getAttribute("x2")) > 0),
      "horizontal guides align with the volatility ticks");
    state.snapshots = [{ ...state.snapshots[1], points: [
      { expiry: expiries[0], iv: 1.05 }, { expiry: expiries[2], iv: 0.5 },
    ] }];
    await nextTick();
    assert.deepEqual([...root.querySelectorAll(".iv-value")].map(label => label.textContent), ["50.0%"],
      "above-ceiling IV values use the off-scale note instead of point labels");
    assert.equal(root.querySelector(".snapshot-off-scale text").textContent, "↑ IV up to 105.0% (off scale)");
    state.snapshots = [{ ...state.snapshots[0], points: [{ expiry: expiries[0], iv: 1.05 }] }];
    await nextTick();
    assert.equal(labels().length, 0, "a fully off-scale stage has no label tethered outside the plot");
    assert.equal([...root.querySelectorAll(".vol-ticks .tick")].at(-1).textContent, "100%",
      "wholly off-scale history still has a valid axis");
    delete host.clientWidth;
    delete host.clientHeight;
    state.view = "forward";
    state.snapshots = buildTermSnapshots([history[0]], expiries, end, "monthly");
    await nextTick();
    assert.match(path(), /h6$/, "isolated observations stay visible");
    state.chartStyle = "scatter";
    state.current = [{ expiry: expiries[2], iv: 0.6 }];
    state.realized = [{ expiry: expiries[2], iv: 0.48 }];
    await nextTick();
    const cloud = root.querySelector(".history-cloud");
    assert.equal(cloud.querySelectorAll("circle").length, history.length);
    assert.equal(cloud.getAttribute("opacity"), null);
    const dots = [...cloud.querySelectorAll("circle")];
    for (const dot of dots) {
      assert.equal(dot.getAttribute("fill"), "#ffffff");
      assert.equal(Number(dot.getAttribute("fill-opacity")), 0.24);
    }
    assert.ok(dots.every(clearsExpiryAxis), "scatter points clear the expiry axis");
    const lastIv = root.querySelector(".iv-value");
    const lastRv = root.querySelector(".rv-value");
    assert.equal(lastIv.textContent, "60.0%");
    assert.equal(lastRv.textContent, "RV 48.0%");
    assert.equal(lastIv.getAttribute("x"), lastRv.getAttribute("x"), "both values are centered on their expiry");
    assert.equal(root.querySelector(".curve-endpoints"), null, "direct labels replace the callouts");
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

    state.current = [{ expiry: expiries[0], iv: 0.67 }, { expiry: expiries[1], iv: 0.804 }, ...state.current];
    const ordinaryRv = [{ expiry: expiries[1], iv: 0.6 }, { expiry: expiries[2], iv: 0.48 }];
    state.realized = ordinaryRv;
    await nextTick();
    const ticksWithoutSpike = ticks();
    state.realized = [{ expiry: expiries[0], iv: 1.76 }, ...ordinaryRv];
    await nextTick();
    assert.deepEqual(ticks(), ticksWithoutSpike, "an isolated RV spike cannot compress the IV curve");
    assert.equal(root.querySelector(".rv-off-scale text").textContent, "↑ RV 176.0% (off scale)");
    const rvPath = root.querySelector(".rv-line path").getAttribute("d");
    const firstRvDot = root.querySelector(".rv-line circle");
    assert.ok(rvPath.startsWith(`M${firstRvDot.getAttribute("cx")},`), "the RV curve begins at its first in-range observation");
    state.realized = [{ expiry: expiries[0], iv: 0.92 }, ...ordinaryRv];
    await nextTick();
    assert.equal(root.querySelector(".rv-off-scale"), null, "an ordinary RV extension stays on the shared scale");
    assert.notDeepEqual(ticks(), ticksWithoutSpike);
    state.current = [];
    state.realized = [];
    await nextTick();
    assert.equal(cloud.querySelectorAll("circle").length, history.length + 2, "history is fully shown while both curves are absent");
    assert.ok([...cloud.querySelectorAll("circle")].every(clearsExpiryAxis),
      "the lowest point clears the expiry axis when the scale fits history");

    Object.defineProperty(host, "clientWidth", { configurable: true, value: 1920 });
    state.view = "iv";
    state.expiries = [[2026, 11, 4], [2026, 11, 5], [2026, 11, 11], [2026, 11, 18], [2026, 11, 25],
      [2027, 0, 29], [2027, 2, 26], [2027, 5, 25], [2027, 8, 24]].map(date => Date.UTC(...date) / 1000);
    state.history = [];
    state.realized = [];
    state.current = state.expiries.map((expiry, index) => ({ expiry, iv: 0.5 + index / 100 }));
    await nextTick();
    const expiryLabels = () => [...root.querySelectorAll(".expiry-ticks text")].map(label => label.textContent);
    const expectedDates = ["4 Dec", "5 Dec", "11 Dec", "18 Dec", "25 Dec", "29 Jan", "26 Mar", "25 Jun", "24 Sep"];
    assert.deepEqual(expiryLabels(), expectedDates, "every categorical expiry is labeled at desktop width");
    Object.defineProperty(host, "clientWidth", { value: 390 });
    state.current = [...state.current];
    await nextTick();
    assert.equal(root.querySelectorAll(".iv-value").length, expectedDates.length, "every quoted expiry keeps its IV value on narrow screens");
    assert.deepEqual(expiryLabels(), expectedDates, "all expiry date labels are kept on narrow screens");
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
