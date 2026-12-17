import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parse, compileScript } from "@vue/compiler-sfc";
import { Window } from "happy-dom";
import { buildTermSnapshots } from "./term-snapshots.js";

test("term structure renders historical snapshot stages and time-scaled expiry trails", async () => {
  const directory = await mkdtemp(fileURLToPath(new URL("../.chart-test-", import.meta.url)));
  const window = new Window({ url: "http://localhost/" });
  let reducedMotion = true;
  window.matchMedia = () => ({ matches: reducedMotion });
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
      { ts: end - day * 86400, expiry: expiries[2], iv: 0.55 + day / 1000, ...(day === 0 ? { spot: 89234.5 } : {}) },
    ]).flat();
    const state = reactive({
      current: [], expiries, history, asOf: end, chartStyle: "lines", view: "iv", asset: "BTC",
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
    const tooltip = () => window.document.querySelector('[role="tooltip"]');
    const observationSvg = root.querySelector("svg");
    Object.defineProperties(observationSvg, {
      createSVGPoint: { value: undefined },
      clientLeft: { value: 0 },
      clientTop: { value: 0 },
    });
    const pointer = (x, y) => observationSvg.dispatchEvent(
      new window.MouseEvent("pointermove", { clientX: x, clientY: y }),
    );
    const hoverDot = dot => pointer(Number(dot.getAttribute("cx")), Number(dot.getAttribute("cy")));
    const latestSnapshotDot = curves().at(-1).querySelector("circle:last-child");
    hoverDot(latestSnapshotDot);
    await nextTick();
    const tooltipCells = () => [...tooltip().children].map(node => node.textContent);
    assert.deepEqual(tooltipCells(), ["Timestamp", "15 Jan 2027 08:00 UTC", "IV", "55.00%", "Index", "$89,234.50"]);
    pointer(1, 1);
    await nextTick();
    assert.equal(tooltip(), null, "the label only appears near a plotted observation");
    assert.equal(root.querySelector("svg title"), null, "Lines has no duplicate native hover tooltip");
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
    assert.deepEqual(largeAxis.map(tick => tick.textContent), ["38.5%", "116.0%"],
      "Lines labels only the lower and upper scale bounds, including above 100%");
    const latestDots = [...curves().at(-1).querySelectorAll("circle")];
    const spikePath = curves()[0].querySelector("path").getAttribute("d");
    assert.ok(Number(spikePath.match(/^M[^,]+,([\d.]+)/)[1]) > 48, "the 112.5% point is inside the plot");
    assert.ok([...root.querySelectorAll(".iv-value")].every((label, index) => {
      const dot = latestDots[index];
      return Number(label.getAttribute("x")) > Number(dot.getAttribute("cx")) &&
        Number(dot.getAttribute("cy")) - Number(label.getAttribute("y")) >= 15;
    }), "snapshot values sit slightly right of and above their dots");
    assert.equal(root.querySelector(".snapshot-off-scale"), null);
    assert.ok(largeAxis.every(tick => Number(tick.querySelector("line").getAttribute("x2")) > 0),
      "horizontal guides align with the volatility ticks");
    state.snapshots = [{ ...state.snapshots[1], points: [
      { expiry: expiries[0], iv: 1.05 }, { expiry: expiries[2], iv: 0.5 },
    ] }];
    await nextTick();
    assert.deepEqual([...root.querySelectorAll(".iv-value")].map(label => label.textContent), ["105.0%", "50.0%"]);
    state.snapshots = [{ ...state.snapshots[0], points: [{ expiry: expiries[0], iv: 1.05 }] }];
    await nextTick();
    assert.equal(root.querySelector(".iv-value").textContent, "105.0%",
      "a snapshot entirely above 100% still renders its value");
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
    const trails = root.querySelector(".history-trails");
    const dots = [...trails.querySelectorAll("circle")];
    assert.equal(dots.length, 14, "only the latest seven days are plotted");
    const value = (dot, name) => Number(dot.getAttribute(name));
    for (const expiry of [expiries[0], expiries[2]]) {
      const trail = dots.filter(dot => dot.__data__.expiry === expiry);
      assert.ok(trail.every((dot, index) => !index || value(trail[index - 1], "cx") < value(dot, "cx")),
        "each expiry's observations run from oldest on the left to newest on the right");
      assert.ok(value(trail[0], "fill-opacity") < value(trail.at(-1), "fill-opacity"), "newer observations are brighter");
      assert.ok(value(trail[0], "fill-opacity") >= 0.2, "older observations remain visible");
      assert.equal(value(trail.at(-1), "fill-opacity"), 0.8, "recent observations remain softer than live markers");
    }
    const latestFar = dots.at(-1);
    hoverDot(latestFar);
    await nextTick();
    assert.deepEqual(tooltipCells(), ["Timestamp", "15 Jan 2027 08:00 UTC", "Forward vol", "55.00%", "Index", "$89,234.50"]);
    const firstPast = dots[0];
    hoverDot(firstPast);
    await nextTick();
    assert.doesNotMatch(tooltip().textContent, /Index/, "observations without an index price omit the row");
    root.querySelector("svg").dispatchEvent(new window.MouseEvent("pointerleave"));
    await nextTick();
    assert.equal(tooltip(), null);
    assert.equal(latestFar.getAttribute("cx"), root.querySelector(".current-quotes circle").getAttribute("cx"),
      "observations at the chart reference time share the live expiry position");
    assert.ok(value(dots[1], "cx") > value(dots.at(-2), "cx"), "a trail stays right of the preceding expiry");
    assert.ok(dots.every(clearsExpiryAxis), "scatter points clear the expiry axis");
    const lastIv = root.querySelector(".iv-value");
    const lastRv = root.querySelector(".rv-value");
    assert.equal(lastIv.textContent, "60.0%");
    assert.equal(lastRv.textContent, "RV 48.0%");
    assert.equal(lastIv.getAttribute("x"), lastRv.getAttribute("x"), "both values are centered on their expiry");
    assert.equal(root.querySelector(".curve-endpoints"), null, "direct labels replace the callouts");
    assert.deepEqual([...root.querySelectorAll(".vol-ticks text")].map(label => label.textContent), ["44.1%", "64.5%"],
      "Scatter labels only the lower and upper scale bounds");
    assert.equal(root.querySelectorAll(".vol-ticks .domain, .expiry-ticks .domain").length, 0,
      "sparse context ticks have no axis spines");
    state.chartStyle = "lines";
    await nextTick();
    assert.equal(root.querySelector(".history-trails"), null);
    state.chartStyle = "scatter";
    await nextTick();
    assert.equal(root.querySelector(".history-trails"), trails, "returning to Scatter retains its cached history");

    const ticks = () => [...root.querySelectorAll(".vol-ticks .tick")]
      .map(tick => [tick.textContent, tick.getAttribute("transform")]);
    const lineTicks = ticks();
    state.history = [...history,
      { expiry: expiries[0], ts: end + 1, iv: 0.95 },
      { expiry: expiries[1], ts: end - 7 * 86400, iv: 0.21 },
    ];
    await nextTick();
    assert.deepEqual(ticks(), lineTicks, "out-of-window observations do not move the scale");
    assert.equal(trails.querySelectorAll("circle").length, 14);
    state.history = [...state.history,
      { expiry: expiries[1], ts: end - 6 * 86400, iv: 1.65 },
      { expiry: expiries[1], ts: end - 3600, iv: 0.05 },
    ];
    await nextTick();
    assert.deepEqual(ticks(), lineTicks, "isolated historical tails cannot stretch either end of the range");
    assert.equal(trails.querySelectorAll("circle").length, 14, "off-scale dots are hidden");
    state.history = [...state.history, ...[2, 3, 4].map(hour => ({
      expiry: expiries[1], ts: end - hour * 3600, iv: 0.95,
    }))];
    await nextTick();
    assert.notDeepEqual(ticks(), lineTicks, "a sustained historical move can still extend the range");
    assert.equal(trails.querySelectorAll("circle").length, 17);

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
    assert.ok(Math.abs(Number(rvPath.match(/^M([^,]+)/)[1]) - value(firstRvDot, "cx")) < 0.001,
      "the RV curve begins at its first in-range observation");
    state.realized = [{ expiry: expiries[0], iv: 1.03 }, ...ordinaryRv];
    await nextTick();
    assert.equal(root.querySelector(".rv-off-scale"), null, "an ordinary RV extension stays on the shared scale");
    assert.notDeepEqual(ticks(), ticksWithoutSpike);
    state.current = [];
    state.realized = [];
    await nextTick();
    assert.equal(trails.querySelectorAll("circle").length, 17, "recent trails render before either curve arrives");
    assert.ok([...trails.querySelectorAll("circle")].every(clearsExpiryAxis),
      "the lowest point clears the expiry axis when the scale fits history");

    Object.defineProperty(host, "clientWidth", { configurable: true, value: 1920 });
    state.view = "iv";
    state.expiries = [[2026, 11, 4], [2026, 11, 5], [2026, 11, 11], [2026, 11, 18], [2026, 11, 25],
      [2027, 0, 29], [2027, 2, 26], [2027, 5, 25], [2027, 8, 24]].map(date => Date.UTC(...date) / 1000);
    state.asOf = Date.UTC(2026, 11, 3) / 1000;
    state.history = [];
    state.realized = [];
    state.current = state.expiries.map((expiry, index) => ({ expiry, iv: 0.5 + index / 100 }));
    await nextTick();
    const expiryLabels = () => [...root.querySelectorAll(".expiry-ticks text")].map(label => label.textContent);
    const quotePositions = [...root.querySelectorAll(".current-quotes circle")].map(dot => value(dot, "cx"));
    const step = quotePositions[1] - quotePositions[0];
    assert.ok(quotePositions.slice(1).every((x, i) => Math.abs(x - quotePositions[i] - step) < 0.001),
      "live expiry dots are equally spaced even when calendar gaps vary");
    const expectedDates = ["4 Dec", "5 Dec", "11 Dec", "18 Dec", "25 Dec", "29 Jan", "26 Mar", "25 Jun", "24 Sep"];
    assert.deepEqual(expiryLabels(), expectedDates, "every expiry fits at desktop width");
    Object.defineProperty(host, "clientWidth", { value: 390 });
    state.current = [...state.current];
    await nextTick();
    assert.deepEqual(expiryLabels(), expectedDates, "expiry dates stay visible on narrow screens");
    assert.equal(root.querySelectorAll(".iv-value").length, expectedDates.length, "every live value keeps its label");
    assert.equal(root.querySelectorAll(".current-quotes circle").length, expectedDates.length, "every quote retains its marker");
    assert.equal(root.querySelectorAll(".current-quotes title").length, expectedDates.length, "every quote retains its details");
    assert.ok(Number(root.querySelector("svg").getAttribute("viewBox").split(" ")[2]) > 390,
      "the chart scrolls horizontally to leave room for every expiry");

    let now = 0;
    Object.defineProperty(window.performance, "now", { value: () => now });
    const fades = new WeakMap();
    window.Element.prototype.animate = function(keyframes, duration) {
      fades.set(this, { keyframes, duration });
    };
    const arrival = { keyframes: [{ opacity: 0.4 }, { opacity: 1 }], duration: 300 };
    const fullChain = state.current;
    state.current = fullChain.slice(0, 3);
    await nextTick();
    const livePath = () => root.querySelector(".live-curve").getAttribute("d");
    const previousLivePath = livePath();
    reducedMotion = false;
    state.current = state.current.map((point, index) => index === 1 ? { ...point, iv: 0.65 } : point);
    await nextTick();
    assert.notEqual(livePath(), previousLivePath, "existing live points update immediately");
    const liveQuotes = () => [...root.querySelectorAll(".current-quotes > g")];
    assert.ok(liveQuotes().every(node => !fades.has(node)), "existing live points stay fully visible");

    state.current = [...state.current, fullChain[3]];
    await nextTick();
    assert.deepEqual(fades.get(liveQuotes().at(-1)), arrival, "a new live point fades in");
    assert.equal(root.querySelectorAll(".live-curve").length, 1, "there is one live curve during arrivals");
    now += 50;
    state.current = [...state.current, fullChain[4]];
    await nextTick();
    assert.equal(fades.get(liveQuotes()[3]).duration, 250, "the first arrival retains its deadline");
    assert.deepEqual(fades.get(liveQuotes()[4]), arrival, "the next arrival gets its own fade");
    now += 300;
    state.loading = true;
    await nextTick();
    assert.ok(liveQuotes().every(node => !fades.has(node)), "a redraw does not replay completed fades");

    reducedMotion = true;
    state.history = [{ expiry: state.expiries[0], ts: state.asOf - 7200, iv: 0.53 }];
    await nextTick();
    reducedMotion = false;
    state.history = [...state.history, { expiry: state.expiries[0], ts: state.asOf - 3600, iv: 0.54 }];
    await nextTick();
    const [existingTrailDot, newTrailDot] = root.querySelectorAll(".history-trails circle");
    assert.equal(fades.get(existingTrailDot), undefined, "existing Scatter history stays visible");
    assert.deepEqual(fades.get(newTrailDot), arrival, "new Scatter history fades in");

    reducedMotion = true;
    state.chartStyle = "lines";
    state.snapshots = [{ ts: state.asOf, ageIndex: 0, highlightLabel: "today", points: state.current.slice(0, 3) }];
    await nextTick();
    const previousSnapshotPath = path();
    reducedMotion = false;
    state.snapshots = [{ ...state.snapshots[0], points: state.current }];
    await nextTick();
    const latestCurve = curves().at(-1);
    const snapshotDots = [...latestCurve.querySelectorAll("circle")];
    assert.notEqual(path(), previousSnapshotPath, "the existing snapshot curve updates immediately");
    assert.equal(fades.get(latestCurve.querySelector("path")), undefined);
    assert.ok(snapshotDots.slice(0, 3).every(node => !fades.has(node)), "existing snapshot points stay fully visible");
    assert.deepEqual(fades.get(snapshotDots.at(-1)), arrival, "new points in an existing snapshot fade in");

    state.snapshots = [...state.snapshots, { ts: state.asOf - 3600, ageIndex: 1, points: state.current }];
    await nextTick();
    assert.deepEqual(fades.get(curves()[0].querySelector("path")), arrival, "new snapshot curves fade in");
    reducedMotion = true;
    state.snapshots = [...state.snapshots, { ts: state.asOf - 7200, ageIndex: 2, points: state.current }];
    await nextTick();
    assert.ok(curves().every(curve => !fades.has(curve.querySelector("path"))), "reduced motion skips new snapshot fades");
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
