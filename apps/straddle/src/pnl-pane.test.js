import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parse, compileScript } from "@vue/compiler-sfc";
import { Window } from "happy-dom";
import history from "./fixtures/btc-straddle-history.json" with { type: "json" };

// Compile the actual client components so the regression covers D3 pointer
// handlers, Vue updates and the app's pane visibility together, without an API.
async function compileComponents(directory) {
  const compiled = new Map();
  return async function compile(filename) {
    if (compiled.has(filename)) return compiled.get(filename);
    const output = resolve(directory, `component-${compiled.size}.mjs`);
    compiled.set(filename, output);
    const { descriptor } = parse(await readFile(filename, "utf8"));
    let { content } = compileScript(descriptor, { id: output, inlineTemplate: true });
    const imports = [...content.matchAll(/from\s+(["'])(\.[^"']+)\1/g)];
    for (const match of imports) {
      const dependency = resolve(dirname(filename), match[2]);
      const target = dependency.endsWith(".vue") ? await compile(dependency) : dependency;
      content = content.replace(match[0], `from ${JSON.stringify(pathToFileURL(target).href)}`);
    }
    await writeFile(output, content);
    return output;
  };
}

test("connecting two dots opens the P&L pane, switches position side, preserves selection, and closes cleanly", async t => {
  const appDirectory = fileURLToPath(new URL("../", import.meta.url));
  const temporary = await mkdtemp(resolve(appDirectory, ".component-test-"));
  const window = new Window({ url: "http://localhost/" });
  const globals = ["window", "document", "Node", "Element", "HTMLElement", "SVGElement", "XMLSerializer", "Image", "ResizeObserver"];
  const originals = new Map(globals.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const key of globals) Object.defineProperty(globalThis, key, { configurable: true, value: key === "window" ? window : window[key] });
  let app;
  try {
    // Capture the SVG handed to the PNG rasterizer without loading a browser image.
    Object.defineProperty(globalThis, "Image", { configurable: true, value: class {} });
    const exportBlobs = [];
    t.mock.method(URL, "createObjectURL", blob => {
      exportBlobs.push(blob);
      return "blob:chart-export";
    });
    t.mock.method(Date, "now", () => history.observations.at(-1).ts * 1000);
    const nextExpiry = history.legs[0].expiry + 90 * 86400;
    const nextPairs = [80000, 80950, 81000, 81500, 82000, 84000].flatMap(strike => history.legs.map(leg => ({
      ...leg, strike, expiry: nextExpiry, name: `${leg.name}-next-${strike}`,
    })));
    t.mock.method(globalThis, "fetch", async input => {
      const url = new URL(input);
      let result;
      if (url.pathname.endsWith("/instruments")) {
        const atSpotPair = history.legs.map(leg => ({ ...leg, strike: 80950, name: `${leg.name}-80950` }));
        const fartherPair = history.legs.map(leg => ({ ...leg, strike: 85800, name: `${leg.name}-85800` }));
        const unpairedCall = { ...history.legs[0], strike: 83000, name: "unpaired-call" };
        result = [...history.legs, ...atSpotPair, ...fartherPair, unpairedCall, ...nextPairs].map(leg => ({
          instrument_name: leg.name, type: "option", underlying: "BTCUSD",
          strike_price: leg.strike, expiration_timestamp: leg.expiry, option_type: leg.type,
          create_time: history.observations[0].ts - 86400 }));
      } else if (url.pathname.endsWith("/index_price_historical_data")) {
        const isSpotSnapshot = !url.searchParams.has("count") || url.searchParams.get("count") === "30";
        const index = url.searchParams.get("resolution") === "1m" && isSpotSnapshot
          ? [[history.observations.at(-1).ts, 80950, 80950, 80950, 80950]]
          : history.observations.map(point => [point.ts, point.spot, point.spot, point.spot, point.spot]);
        result = { index };
      } else if (url.pathname.endsWith("/mark_price_historical_data")) {
        const instrument = url.searchParams.get("instrument_name");
        if (instrument.endsWith("-next-81000")) {
          result = { mark: null };
        } else if (instrument.endsWith("-next-81500")) {
          result = { mark: [] };
        } else {
          const leg = history.legs.findIndex(item => instrument.startsWith(item.name));
          assert.ok(leg >= 0, "only listed fixture legs are requested");
          result = { mark: history.observations.map(point => [point.ts,
            ...Array(4).fill(point.marks[leg]), ...Array(4).fill(point.reportedIvs[leg])]) };
        }
      } else {
        assert.fail(`Unexpected API request: ${url.pathname}`);
      }
      return { ok: true, json: async () => ({ result }) };
    });
    const compile = await compileComponents(temporary);
    const filename = await compile(fileURLToPath(new URL("./App.vue", import.meta.url)));
    const { createApp, nextTick } = await import("vue");
    const { default: App } = await import(pathToFileURL(filename).href);
    window.document.body.innerHTML = '<div id="app"></div>';
    const errors = [];
    app = createApp(App);
    app.config.errorHandler = error => errors.push(error);
    app.mount(window.document.querySelector("#app"));
    const settle = async () => {
      for (let i = 0; i < 6; i += 1) {
        await new Promise(resolve => setImmediate(resolve));
        await nextTick();
      }
      assert.deepEqual(errors, [], "no component runtime errors");
    };
    await settle();
    assert.equal(window.document.querySelector("#option-strike .pillValue").textContent.trim(), "81,000",
      "the default skips the exact spot strike and selects the first complete pair strictly above it");
    const period = window.document.querySelector(".periodPicker .toolbarTrigger");
    const periodValue = () => window.document.querySelector(".periodPicker .pillValue").textContent;
    const resolutionValue = () => window.document.querySelector("#resolution .pillValue").textContent.trim();
    assert.equal(periodValue(), "Auto · 30d", "short maturities use the 30-day automatic floor");
    assert.equal(resolutionValue(), "Auto · 15m");
    period.click();
    await settle();
    const preset = label => [...window.document.querySelectorAll(".periodPresets button")]
      .find(button => button.textContent.trim() === label);
    preset("7d").click();
    await settle();
    assert.equal(periodValue(), "7d", "manual lookbacks can still be shorter than 30 days");
    assert.equal(resolutionValue(), "Auto · 5m");
    preset("30d").click();
    await settle();
    assert.equal(resolutionValue(), "Auto · 15m");
    preset("90d").click();
    await settle();
    assert.equal(resolutionValue(), "Auto · 1h");
    preset("180d").click();
    await settle();
    assert.equal(periodValue(), "180d", "a long preset remains selectable at a finer resolution");
    assert.equal(resolutionValue(), "Auto · 1h");
    const callsBeforeYear = globalThis.fetch.mock.callCount();
    preset("1y").click();
    await settle();
    assert.equal(periodValue(), "365d");
    assert.equal(resolutionValue(), "Auto · 4h");
    assert.ok(globalThis.fetch.mock.calls.slice(callsBeforeYear)
      .map(call => new URL(call.arguments[0]))
      .some(url => url.pathname.endsWith("/index_price_historical_data") &&
        url.searchParams.get("resolution") === "1h" &&
        Number(url.searchParams.get("to")) - Number(url.searchParams.get("from")) > 365 * 86400));
    preset("2d").click();
    await settle();
    assert.equal(periodValue(), "2d", "shortening the period keeps the selected duration");
    assert.equal(resolutionValue(), "Auto · 1m");
    preset("Auto").click();
    await settle();
    assert.equal(periodValue(), "Auto · 30d");
    period.click();
    const selectResolution = async label => {
      window.document.querySelector("#resolution").click();
      await settle();
      [...window.document.querySelectorAll("#resolution-menu button")]
        .find(button => button.textContent.trim() === label).click();
      await settle();
    };
    const requestsBeforeMinute = globalThis.fetch.mock.callCount();
    await selectResolution("1m");
    assert.equal(periodValue(), "Auto · 30d");
    const minuteIndexRequests = globalThis.fetch.mock.calls.slice(requestsBeforeMinute)
      .map(call => new URL(call.arguments[0]))
      .filter(url => url.pathname.endsWith("/index_price_historical_data") && url.searchParams.get("resolution") === "1m");
    assert.ok(
      minuteIndexRequests.some(({ searchParams }) =>
        Number(searchParams.get("to")) - Number(searchParams.get("from")) === 30 * 86400 &&
        Number(searchParams.get("count")) <= 1440),
      "minute-resolution spot history requests the full 30-day interval in bounded pages",
    );
    period.click();
    await settle();
    const slider = window.document.querySelector('.periodSlider input[type="range"]');
    const requestsBeforeDrag = globalThis.fetch.mock.callCount();
    slider.valueAsNumber = Number(slider.max) + 1 - 6 * 24 * 60;
    slider.dispatchEvent(new window.Event("input", { bubbles: true }));
    await settle();
    assert.equal(window.document.querySelector(".periodSpan").textContent, "6d · 5m candles");
    assert.equal(globalThis.fetch.mock.callCount(), requestsBeforeDrag, "dragging previews the resolution without fetching");
    slider.dispatchEvent(new window.Event("change", { bubbles: true }));
    await settle();
    assert.equal(periodValue(), "6d");
    assert.equal(resolutionValue(), "Auto · 5m", "committing the slider replaces a manual resolution");
    assert.ok(globalThis.fetch.mock.calls.slice(requestsBeforeDrag)
      .map(call => new URL(call.arguments[0]))
      .some(url => url.pathname.endsWith("/index_price_historical_data") &&
        url.searchParams.get("resolution") === "5m" &&
        Number(url.searchParams.get("to")) - Number(url.searchParams.get("from")) === 6 * 86400));
    preset("Auto").click();
    await settle();
    period.click();
    await selectResolution("1d");
    assert.equal(periodValue(), "Auto · 30d", "a manual resolution does not change the period");
    assert.equal(resolutionValue(), "1d");
    period.click();
    await settle();
    preset("7d").click();
    await settle();
    assert.equal(periodValue(), "7d");
    assert.equal(resolutionValue(), "Auto · 5m", "a period preset resets the manual resolution");
    period.click();
    await selectResolution("15m");
    assert.equal(periodValue(), "7d");
    assert.equal(resolutionValue(), "15m");
    period.click();
    await settle();
    preset("Auto").click();
    await settle();
    assert.equal(periodValue(), "Auto · 30d");
    assert.equal(resolutionValue(), "Auto · 15m", "returning to the automatic period also resets resolution");
    period.click();
    const singlePrices = [...window.document.querySelectorAll(".priceLabels text")]
      .filter(node => /^BE (Low|High) = /.test(node.textContent));
    assert.deepEqual(singlePrices.map(node => node.getAttribute("fill")), ["#e3e4e7", "#e3e4e7"]);
    const button = [...window.document.querySelectorAll("button")].find(node => node.textContent.trim() === "Straddle P&L");
    assert.ok(button);
    window.localStorage.clear();
    const callsBeforePnl = globalThis.fetch.mock.callCount();
    button.click();
    await settle();
    assert.equal(periodValue(), "Auto · 2d", "the P&L period starts in Auto for a straddle expiring today");
    assert.equal(resolutionValue(), "Auto · 1m");
    const pnlRequests = globalThis.fetch.mock.calls.slice(callsBeforePnl).map(call => new URL(call.arguments[0]));
    for (const [endpoint, count] of [["index_price_historical_data", 1], ["mark_price_historical_data", 2]]) {
      const requests = pnlRequests.filter(url => url.pathname.endsWith(endpoint) &&
        url.searchParams.get("resolution") === "1m" &&
        Number(url.searchParams.get("to")) - Number(url.searchParams.get("from")) === 2 * 86400);
      assert.equal(requests.length, count, "the two-day window is used for spot and both legs");
    }
    period.click();
    await settle();
    preset("7d").click();
    await settle();
    assert.equal(periodValue(), "7d");
    preset("Auto").click();
    await settle();
    assert.equal(periodValue(), "Auto · 2d");
    period.click();
    // The attribution fixture contains hourly candles.
    await selectResolution("1h");
    const savePng = window.document.querySelector('button[aria-label="Download PNG"]');
    const exportSvg = async () => {
      const count = exportBlobs.length;
      savePng.click();
      await settle();
      assert.equal(exportBlobs.length, count + 1, "Save PNG exports one image");
      return new window.DOMParser().parseFromString(await exportBlobs.at(-1).text(), "image/svg+xml").documentElement;
    };
    const fullScatterExport = await exportSvg();
    assert.equal(fullScatterExport.getAttribute("viewBox"), "0 0 1316 620", "the full-width scatter exports without an instrument title");
    const points = [...window.document.querySelectorAll("circle.main-point")];
    assert.equal(points.length, history.observations.length);
    const chartData = points.map(dot => dot.__data__);
    const prices = chartData.map(point => point.index_price_close);
    const volatilities = chartData.map(point => point.iv_close).filter(Number.isFinite);
    const axis = window.document.querySelector(".index-price-axis");
    const ticks = [...axis.querySelectorAll(".tick")].map(tick => tick.__data__);
    assert.ok(ticks.length >= 3 && ticks.length <= 6);
    assert.ok(ticks[0] <= Math.min(...prices) && ticks.at(-1) >= Math.max(...prices));
    assert.equal(axis.querySelector("line, path"), null, "the price axis only shows labels");
    assert.equal(fullScatterExport.querySelector(".index-price-axis").innerHTML, axis.innerHTML);
    assert.doesNotMatch(fullScatterExport.textContent, /High |Low |Spot |Min vol|Max vol/);
    for (const iv of [Math.min(...volatilities), Math.max(...volatilities)]) {
      assert.ok(fullScatterExport.textContent.includes(`${(iv * 100).toFixed(1)}%`));
    }
    assert.equal(window.document.querySelector(".pnlPane"), null);
    const select = async point => {
      point.dispatchEvent(new window.PointerEvent("pointerdown", { bubbles: true, cancelable: true }));
      await settle();
      // A resize can retarget the click generated after the original pointerdown.
      window.document.querySelector(".chartWrap").dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
      await settle();
    };
    await select(points[0]);
    assert.equal(window.document.querySelector(".pnlPane"), null, "one dot does not open attribution");
    await select(points.at(-1));
    const pane = window.document.querySelector(".pnlPane");
    assert.ok(pane, "the second dot opens a pane alongside the chart");
    assert.ok(window.document.querySelector(".straddleWorkspace--selected"));
    assert.match(pane.textContent, /Greeks P&L/);
    assert.match(pane.textContent, /[−-]\$409\.71/);
    assert.equal(pane.querySelectorAll("svg").length, 1, "the pane contains one chart");
    assert.equal(pane.querySelector("table, details, input[type=file]"), null, "no report or upload UI");
    const longButton = pane.querySelector('[aria-label="Long position"]');
    const shortButton = pane.querySelector('[aria-label="Short position"]');
    assert.equal(longButton.getAttribute("aria-pressed"), "true", "positions start long");
    assert.equal(shortButton.getAttribute("aria-pressed"), "false");
    assert.match(pane.querySelector(".range").textContent, /^Selected: /);
    const legend = [...pane.querySelectorAll('.legend [role="button"]')];
    assert.deepEqual(legend.map(node => node.getAttribute("aria-label")), ["Long P&L", "Delta", "Gamma − Theta", "Vega", "Model diff."]);
    const totalValue = legend[0].querySelector(".composition-value");
    assert.doesNotMatch(pane.querySelector("svg").textContent, /ROI/);
    assert.equal(legend[0].getAttribute("aria-describedby"), totalValue.id);
    assert.match(legend.find(node => node.getAttribute("aria-label") === "Delta").querySelector("title").textContent, /stays fixed/);
    const components = legend.map(node => Number(node.querySelector(".composition-value").textContent.replaceAll("−", "-").replaceAll(/[$,]/g, "")));
    assert.ok(Math.abs(components[0] - components.slice(1).reduce((sum, value) => sum + value, 0)) < 0.03, "the numeric composition sums to total P&L");
    const scatter = window.document.querySelector(".chartWrap svg");
    const priceTick = scatter.querySelector(".index-price-axis text");
    assert.equal(pane.querySelector("svg").getAttribute("font-family"), priceTick.style.fontFamily);
    assert.equal(Number(totalValue.getAttribute("font-size")), Number(pane.querySelector("svg").getAttribute("font-size")), "ROI inherits the same size as the P&L values");
    assert.equal(pane.querySelector(".range").tagName.toLowerCase(), "desc", "selected period is available to screen readers without a visible caption");
    assert.doesNotMatch(scatter.textContent, /STRADDLE/, "the scatter title is omitted");
    assert.equal(pane.querySelectorAll("path.pnl-line").length, 5);
    assert.ok(pane.querySelector(".total-area"), "total P&L has a gradient fill");
    legend[0].dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
    await settle();
    assert.equal(pane.querySelector(".total-area"), null, "hiding total P&L also hides its fill");
    legend[0].dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
    await settle();
    assert.ok(pane.querySelector(".total-area"));
    legend.find(node => node.getAttribute("aria-label") === "Gamma − Theta").dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
    await settle();
    assert.equal(pane.querySelector('path[data-series="gammaTheta"]'), null, "legend toggles the combined gamma and theta line");
    assert.equal((await exportSvg()).querySelector('path[data-series="gammaTheta"]'), null, "export respects hidden P&L lines");
    assert.equal(legend[2].querySelector(".composition-value").textContent, "−$217.17", "time decay is deducted from convexity and remains in the composition when hidden");
    legend.find(node => node.getAttribute("aria-label") === "Gamma − Theta").dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
    await settle();
    assert.ok(pane.querySelector('path[data-series="gammaTheta"]'));
    assert.equal(window.document.querySelector(".chartWrap svg").getAttribute("viewBox"), "0 0 640 620");

    const originalRange = pane.querySelector(".range").textContent;
    const longPaths = [...pane.querySelectorAll("path.pnl-line")].map(node => node.getAttribute("d"));
    const svg = pane.querySelector("svg");
    t.mock.method(svg, "getBoundingClientRect", () => ({ left: 0, top: 0, width: 640, height: 620 }));
    const hoverLastPoint = () => svg.dispatchEvent(new window.PointerEvent("pointermove", { clientX: 602, clientY: 300 }));
    hoverLastPoint();
    await settle();
    const tooltipValues = () => [...pane.querySelectorAll(".tooltip-value span:last-child")].map(node => node.textContent);
    const longTooltipValues = tooltipValues();
    assert.equal(longTooltipValues.length, components.length + 1);
    assert.match(longTooltipValues[0], /^[−-]13\.7%$/);
    const requestsBeforeToggle = globalThis.fetch.mock.callCount();
    shortButton.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
    await settle();
    assert.equal(shortButton.getAttribute("aria-pressed"), "true");
    assert.equal(longButton.getAttribute("aria-pressed"), "false");
    assert.equal(legend[0].getAttribute("aria-label"), "Short P&L");
    assert.equal(totalValue.textContent, "$409.71");
    const shortComponents = legend.map(node => Number(node.querySelector(".composition-value").textContent.replaceAll("−", "-").replaceAll(/[$,]/g, "")));
    shortComponents.forEach((value, index) => assert.ok(Math.abs(value + components[index]) < 0.005, "all attribution components reverse sign"));
    assert.notDeepEqual([...pane.querySelectorAll("path.pnl-line")].map(node => node.getAttribute("d")), longPaths, "chart lines update for the short position");
    assert.notDeepEqual(tooltipValues(), longTooltipValues, "hover values update with the side");
    assert.equal(tooltipValues()[0], "13.7%");
    assert.equal(tooltipValues()[1], "$409.71");
    assert.equal(pane.querySelector(".range").textContent, originalRange, "toggling side preserves the selected range");
    assert.equal(globalThis.fetch.mock.callCount(), requestsBeforeToggle, "side changes use the loaded history");

    const exported = await exportSvg();
    assert.equal(exported.getAttribute("viewBox"), "0 0 1328 620", "the selected workspace exports both panes with a 48px gap");
    assert.equal(exported.getAttribute("width"), "1328");
    assert.equal(exported.getAttribute("height"), "620");
    const exportedCharts = [...exported.querySelectorAll("svg")];
    assert.equal(exportedCharts.length, 2);
    assert.deepEqual(exportedCharts.map(chart => chart.getAttribute("x")), ["0", "688"], "the panels are separated by a 48px gap");
    assert.deepEqual(exportedCharts.map(chart => chart.getAttribute("width")), ["640", "640"]);
    assert.equal(exportedCharts[0].querySelectorAll("circle.main-point").length, points.length);
    assert.equal(exportedCharts[0].innerHTML, scatter.innerHTML, "bubble colors and the selected-range connector are preserved");
    assert.doesNotMatch(exported.textContent, /BTC ·/);
    const expectedPnl = svg.cloneNode(true);
    expectedPnl.querySelector(".position-toggle").remove();
    assert.equal(exportedCharts[1].innerHTML, expectedPnl.innerHTML, "P&L, gradients and visible lines are preserved without the position control");
    assert.equal(exported.querySelector(".position-toggle"), null, "the position toggle is omitted from PNG export");
    assert.ok(svg.querySelector(".position-toggle"), "the live position toggle stays visible");
    const exportedTotal = exported.querySelector('.legend [data-series="marked"]');
    assert.match(exportedTotal.textContent, /Short P&L\$409\.71/);
    assert.doesNotMatch(exported.textContent, /ROI/);
    assert.equal(exported.querySelector(".range").textContent, originalRange);
    assert.equal(svg.parentElement.className, "plot", "export leaves the live pane attached");

    longButton.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await settle();
    assert.equal(legend[0].getAttribute("aria-label"), "Long P&L");
    assert.deepEqual([...pane.querySelectorAll("path.pnl-line")].map(node => node.getAttribute("d")), longPaths);
    assert.deepEqual(tooltipValues(), longTooltipValues);
    shortButton.dispatchEvent(new window.KeyboardEvent("keydown", { key: " ", bubbles: true }));
    await settle();
    assert.equal(shortButton.getAttribute("aria-pressed"), "true", "space selects the short position");
    await select(points[10]);
    assert.ok(window.document.querySelector(".pnlPane"), "a third dot updates the open pane");
    assert.notEqual(window.document.querySelector(".pnlPane .range").textContent, originalRange);
    assert.equal(shortButton.getAttribute("aria-pressed"), "true", "updating the range keeps the position side");

    window.document.querySelector(".chartWrap").click();
    await settle();
    assert.equal(window.document.querySelector(".pnlPane"), null);
    assert.equal(window.document.querySelector(".chartWrap svg").getAttribute("viewBox"), "0 0 1316 620");

    await select(points[0]);
    await select(points.at(-1));
    assert.ok(window.document.querySelector(".pnlPane"), "selection can open the pane again");
    window.document.querySelector(".chartWrap").click();
    await settle();
    assert.equal(window.document.querySelector(".pnlPane"), null, "clicking the background closes attribution");

    const selectMaturity = async position => {
      window.document.querySelector("#option-maturity").click();
      await settle();
      window.document.querySelector(`#option-maturity-menu button:${position}-child`).click();
      await settle();
    };
    const selectedStrike = () => window.document.querySelector("#option-strike .pillValue")?.textContent.trim();
    const chartError = () => window.document.querySelector(".topBar .error")?.textContent;

    await selectMaturity("last");
    assert.equal(periodValue(), "Auto · 181d", "the automatic P&L period grows with time remaining");
    assert.equal(chartError(), undefined, "malformed and empty mark histories recover during a maturity switch");
    assert.equal(selectedStrike(), "82,000", "the nearest higher strike with history is selected");
    assert.ok(window.document.querySelector("circle.main-point"), "the replacement strike has plotted history");

    await selectMaturity("first");
    assert.equal(periodValue(), "Auto · 2d", "the automatic P&L period shrinks when switching back");
    assert.equal(chartError(), undefined, "switching from an unlisted strike succeeds");
    assert.equal(selectedStrike(), "85,800", "unlisted 82,000 advances to 85,800 even though 81,000 is closer");

    await selectMaturity("last");
    assert.match(chartError(), /No higher strike with option history is available/);
    assert.equal(window.document.querySelector("circle.main-point"), null, "an older maturity's marks are cleared");

    window.document.querySelector("#option-strike").click();
    await settle();
    window.document.querySelector("#option-strike-menu button:last-child").click();
    await settle();
    assert.equal(chartError(), undefined, "a manual strike selection recovers when all strikes are lower");
    assert.equal(selectedStrike(), "84,000");

    period.click();
    await settle();
    preset("7d").click();
    await settle();
    assert.equal(periodValue(), "7d");
    period.click();
    [...window.document.querySelectorAll("button")].find(node => node.textContent.trim() === "Break-even").click();
    await settle();
    assert.match(window.document.querySelector(".periodPicker .pillValue").textContent, /^Auto · 18\d(?:\.\d)?d$/,
      "longer maturities retain the maturity-based automatic window");

    [...window.document.querySelectorAll("button")].find(node => node.textContent.trim() === "Theta cone").click();
    await settle();
    const coneLabels = [...window.document.querySelectorAll(".priceLabels text[role=button]")];
    assert.equal(coneLabels.length, 2);
    for (const label of coneLabels) {
      const [maturity, arrow, price] = label.querySelectorAll("tspan");
      assert.equal(label.getAttribute("fill"), "#e3e4e7");
      assert.equal(label.getAttribute("opacity"), "1");
      assert.equal(maturity.hasAttribute("fill"), false);
      assert.equal(price.hasAttribute("fill"), false);
      assert.equal(arrow.getAttribute("fill"), arrow.textContent.includes("↓") ? "#ca6660" : "#3aaa7a");
    }

    await selectMaturity("first");
    window.document.querySelector("#option-strike").click();
    await settle();
    [...window.document.querySelectorAll("#option-strike-menu button")]
      .find(node => node.textContent.trim() === "80,950").click();
    await settle();
    const projection = () => window.document.querySelector('path[stroke-dasharray="6,4"]');
    const chartBoundary = (history.observations.at(-1).ts + 30 * 86400) * 1000;
    assert.equal(+projection().__data__.at(-1).date, chartBoundary);
    const bands = [...window.document.querySelectorAll(".rangeBands path")].map(node => node.__data__);
    assert.equal(bands.length, 2, "both maturity cones remain visible");
    assert.equal(+bands.find(band => band.expiryTs === nextExpiry).points.at(-1).date, chartBoundary);
    assert.equal(+bands.find(band => band.expiryTs !== nextExpiry).points.at(-1).date, history.legs[0].expiry * 1000);
    assert.equal(window.document.querySelectorAll('.priceLabels text[aria-label*="after holding for 30 days"]').length, 2);

    [...window.document.querySelectorAll("button")].find(node => node.textContent.trim() === "Break-even").click();
    await settle();
    assert.equal(window.document.querySelector(".periodPicker .pillValue").textContent, "Auto · 60d");
    assert.equal(resolutionValue(), "Auto · 1h", "all maturities fetch hourly closes for the standard window");
    assert.equal(+projection().__data__.at(-1).date, (history.observations.at(-1).ts + 60 * 86400) * 1000);
    const rightEdge = Number(window.document.querySelector("clipPath rect").getAttribute("width"));
    const levelEnds = [...window.document.querySelectorAll(".breakEvenLevels g path:first-child")]
      .map(node => Number(node.getAttribute("d").split("H").at(-1)));
    assert.equal(levelEnds.length, 4, "both maturities retain both break-even levels");
    assert.equal(levelEnds.filter(x => x === rightEdge).length, 2, "later break-even levels stop at the right edge");
    button.click();
    await settle();
    assert.equal(periodValue(), "7d", "the manual P&L period survives switching modes and expirations");
  } finally {
    app?.unmount();
    await window.happyDOM.close();
    for (const [key, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
    await rm(temporary, { recursive: true, force: true });
  }
});
