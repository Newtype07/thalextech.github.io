"""Build the prototype's frozen observations. No forecasts or labels in this step."""
from pathlib import Path
import json
import numpy as np
import pandas as pd

HERE = Path(__file__).parent
HOURLY = HERE.parents[2] / "backtest/source-data/thalex"
MINUTES = Path.home() / "Code/data/thalex/index_1m"
DAY = pd.Timedelta(days=1)


def daily_options():
    # The timestamp identifies the opening of the hour. Close is available one hour later.
    columns = ["ts", "instrument_name", "mark_price_close", "iv_close"]
    for file in sorted(HOURLY.glob("OBTCUSD_marks_1h_*.parquet")):
        frame = pd.read_parquet(file, columns=columns)
        names = frame.instrument_name.drop_duplicates()
        parts = names.str.split("-", expand=True)
        expiries = pd.to_datetime(parts[1], format="%d%b%y") + pd.Timedelta(hours=8)
        frame["ts"] = pd.to_datetime(frame.ts, unit="s") + pd.Timedelta(hours=1)
        frame["expiry"] = frame.instrument_name.map(dict(zip(names, expiries)))
        frame = frame[(frame.ts < frame.expiry) & (frame.ts >= frame.expiry - DAY)].copy()
        frame["strike"] = frame.instrument_name.map(dict(zip(names, parts[2].astype(int))))
        frame["cp"] = frame.instrument_name.str[-1]
        yield frame


def index_closes():
    series = pd.concat(pd.read_parquet(f, columns=["date_time", "close"])
                       for f in sorted(MINUTES.glob("month=*/*.parquet"))).set_index("date_time").close
    series.index = series.index.tz_localize(None) + pd.Timedelta(minutes=1)
    return series


def sessions(index, marks):
    # Last date with a complete hourly options archive in this snapshot.
    for expiry, chain in marks.groupby("expiry"):
        start = expiry - DAY
        if start > pd.Timestamp("2026-12-09 08:00"):
            break
        entry = chain[chain.ts == start]
        strikes = entry.groupby("strike").cp.nunique()
        strikes = strikes[strikes == 2].index
        if not len(strikes) or start not in index.index:
            continue
        spot = index.at[start]
        strike = min(strikes, key=lambda k: abs(k - spot))
        atm = entry[entry.strike == strike]
        # All matching variables end at 08:00. No later event can change the strike or features.
        prev = index.reindex(pd.date_range(start - 7*DAY, start, freq="1h")).to_numpy()
        if not np.isfinite(prev).all():
            continue
        log_returns = np.diff(np.log(prev))
        daily = np.linalg.norm(log_returns[-24:])
        weekly = np.linalg.norm(log_returns)
        features = [daily*np.sqrt(365.25), weekly*np.sqrt(365.25/7),
                    (spot - prev.min()) / np.ptp(prev), np.log(spot / prev[-25]) / daily]
        held = chain[(chain.strike == strike) & (chain.cp == "C")].sort_values("ts")
        prices = index.reindex(pd.date_range(start, expiry, freq="5min")).to_numpy()
        settlement = index.loc[expiry-pd.Timedelta(minutes=29):expiry]
        complete = (len(held) == 24 and len(settlement) == 30 and np.isfinite(prices).all()
                    and (held.iv_close > 0).all() and settlement.notna().all())
        row = dict(day=start.strftime("%Y-%m-%d"), spot=round(spot, 4), strike=int(strike),
                   mark=round(atm.mark_price_close.sum(), 4), iv=round(atm.iv_close.mean(), 7),
                   features=np.round(features, 6).tolist())
        if complete:
            row["tape"] = dict(spot=prices.round(4).tolist(), iv=held.iv_close.round(7).tolist(),
                               settle=round(settlement.mean(), 5))
        yield row


if __name__ == "__main__":
    rows = list(sessions(index_closes(), pd.concat(daily_options(), ignore_index=True)))
    print(len(rows), "observations,", sum("tape" in r for r in rows), "complete replays")
    (HERE/"archive.json").write_text(json.dumps(rows, separators=(",", ":"), allow_nan=False))
