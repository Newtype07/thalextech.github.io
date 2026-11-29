import { fileURLToPath } from "node:url";
import { asyncBufferFromFile, parquetReadObjects } from "hyparquet";
import { buildBacktestData } from "../../backtest/scripts/build-backtest-data.mjs";

// Reuse opening-IV preparation to preserve the chart's observations. Only
// volatility history is emitted; no backtest run or strategy shards.
const sourceDir = fileURLToPath(new URL("../../backtest/source-data/thalex/", import.meta.url));
for (const asset of ["BTC", "ETH"]) {
  await buildBacktestData({
    underlying: asset,
    sourceDir,
    outputDir: fileURLToPath(new URL(`../public/history-cache/${asset.toLowerCase()}/`, import.meta.url)),
    ivRvOnly: true,
    readParquetFile: async (filename, columns) =>
      parquetReadObjects({ file: await asyncBufferFromFile(filename), columns }),
  });
}
