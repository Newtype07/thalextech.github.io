import {
  reportThalexStreamError,
  requestThalex as request,
  takeThalexRequest,
  THALEX_WS_URL,
} from "./thalex-rest.js";

// REST and batched WebSocket tickers share one normalization boundary.
export function normalizeTicker(instrument, ticker) {
  if (!(
    Number.isFinite(ticker.iv) &&
    ticker.iv > 0 &&
    Number.isFinite(ticker.index) &&
    ticker.index > 0 &&
    Number.isFinite(ticker.mark_timestamp)
  ))
    throw new Error("Missing live IV/index");
  if (Math.abs(Date.now() / 1000 - ticker.mark_timestamp) > 120)
    throw new Error("Live mark is over two minutes old");
  const quote = {
    ...instrument,
    iv: ticker.iv,
    spot: ticker.index,
    ts: ticker.mark_timestamp,
  };
  return quote;
}

export function fetchStreamSnapshot(
  chain,
  {
    url,
    WebSocketImpl,
    signal,
    onQuotes = () => {},
    onUnavailable = () => {},
    timeoutMs = 8000,
  },
) {
  signal?.throwIfAborted();
  if (!WebSocketImpl || !url || !chain.length) return Promise.resolve([]);
  const instruments = new Map(chain.map((i) => [i.name, i]));
  const channels = new Set(
    chain.map((i) => `lwt_options.${i.name.split("-")[0]}USD.all.1000ms`),
  );
  return new Promise((resolve, reject) => {
    const connection = new AbortController();
    const requestSignal = signal ? AbortSignal.any([signal, connection.signal]) : connection.signal;
    let socket,
      timer,
      settleTimer,
      settled = false;
    const quotes = new Map();
    const received = new Set();
    const cleanup = () => {
      connection.abort();
      clearTimeout(timer);
      clearTimeout(settleTimer);
      signal?.removeEventListener("abort", abort);
      if (socket) {
        socket.removeEventListener("open", open);
        socket.removeEventListener("message", message);
        socket.removeEventListener("error", failed);
        socket.removeEventListener("close", failed);
        socket.close();
      }
    };
    const finish = (error) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (error) reject(error);
      else resolve([...quotes.values()]);
    };
    const abort = () => finish(signal.reason);
    const failed = () => finish(); // REST fills only the missing names.
    const open = () =>
      takeThalexRequest(requestSignal, () => socket.send(
        JSON.stringify({
          id: 1,
          method: "public/subscribe",
          params: { channels: [...channels] },
        }),
      )).catch(error => finish(error));
    const message = (event) => {
      let body;
      try {
        body = JSON.parse(event.data);
      } catch {
        return;
      }
      if (body.error) {
        void reportThalexStreamError(body.error).then(error => finish(error));
        return;
      }
      if (
        (body.id === 1 &&
          Array.isArray(body.result) &&
          body.result.length === 0)
      ) {
        finish();
        return;
      }
      if (!channels.has(body.channel_name) || !body.notification?.tickers) return;
      const previousCount = received.size;
      for (const [name, row] of Object.entries(body.notification.tickers)) {
        const instrument = instruments.get(name);
        if (!instrument) continue;
        received.add(name);
        try {
          if (!Array.isArray(row)) throw new Error("Invalid live ticker");
          quotes.set(
            name,
            normalizeTicker(instrument, {
              mark_timestamp: row[0],
              index: row[2],
              iv: row[4],
            }),
          );
        } catch (error) {
          quotes.delete(name);
          onUnavailable(name, error);
        }
      }
      onQuotes([...quotes.values()]);
      if (received.size === instruments.size) finish();
      else if (received.size > previousCount) {
        clearTimeout(settleTimer);
        settleTimer = setTimeout(() => finish(), 1500);
      }
    };
    try {
      socket = new WebSocketImpl(url);
      socket.addEventListener("open", open);
      socket.addEventListener("message", message);
      socket.addEventListener("error", failed);
      socket.addEventListener("close", failed);
      signal?.addEventListener("abort", abort, { once: true });
      timer = setTimeout(() => finish(), timeoutMs);
    } catch (error) {
      finish(error);
    }
  });
}

async function pool(items, concurrency, work, signal) {
  let cursor = 0;
  await Promise.all(
    Array.from({ length: Math.min(concurrency, items.length) }, async () => {
      while (cursor < items.length) {
        signal?.throwIfAborted();
        await work(items[cursor++]);
      }
    }),
  );
}

export async function fetchLiveQuotes(
  chain,
  {
    signal,
    onProgress = () => {},
    onQuotes = () => {},
    WebSocketImpl = typeof window !== "undefined" ? globalThis.WebSocket : null,
    streamTimeoutMs = 8000,
  } = {},
) {
  let quotes = [];
  const failures = [];
  const unavailable = new Map();
  let rateLimitWarning = null;
  try {
    quotes = await fetchStreamSnapshot(chain, {
      url: THALEX_WS_URL,
      WebSocketImpl,
      signal,
      timeoutMs: streamTimeoutMs,
      onUnavailable: (name, error) => unavailable.set(name, error.message),
      onQuotes: (rows) => {
        onQuotes(rows);
        onProgress(rows.length, chain.length);
      },
    });
  } catch (error) {
    signal?.throwIfAborted();
    if (error.isRateLimit) rateLimitWarning = error.message;
  }
  const streamed = new Set(quotes.map((q) => q.name));
  for (const name of streamed) unavailable.delete(name);
  for (const [name, message] of unavailable) failures.push(`${name}: ${message}`);
  let done = quotes.length + unavailable.size;
  onProgress(done, chain.length);
  await pool(
    chain
      .filter((i) => !streamed.has(i.name) && !unavailable.has(i.name))
      .sort((a, b) => a.expiry - b.expiry || a.strike - b.strike),
    8,
    async (instrument) => {
      try {
        const ticker = await request(
          "ticker",
          { instrument_name: instrument.name },
          signal,
        );
        quotes.push(normalizeTicker(instrument, ticker));
        onQuotes([...quotes]);
      } catch (error) {
        signal?.throwIfAborted();
        if (error.isRateLimit) rateLimitWarning = error.message;
        failures.push(`${instrument.name}: ${error.message}`);
      }
      onProgress(++done, chain.length);
    },
    signal,
  );
  return {
    quotes,
    failures,
    rateLimitWarning,
    transport:
      streamed.size + unavailable.size === chain.length
        ? "websocket"
        : streamed.size
          ? "mixed"
          : "rest",
  };
}
