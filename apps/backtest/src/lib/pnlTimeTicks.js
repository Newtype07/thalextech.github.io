import { utcDay, utcFormat, utcYear } from "d3";

const formatYear = utcFormat("%Y");
const formatMonth = utcFormat("%b %y");
const formatDay = utcFormat("%-d %b");

export function pnlTimeTicks(scale, count) {
  const [start, end] = scale.domain();
  if (+end > +utcYear.offset(start, 1)) {
    return utcYear.range(start, new Date(+end + 1))
      .map(time => ({ time, label: formatYear(time) }));
  }
  const ticks = scale.ticks(count).filter(time => +time === +utcDay.floor(time));
  // Sub-monthly ticks can share a month, so include the calendar day.
  const format = ticks.some(time => time.getUTCDate() !== 1) ? formatDay : formatMonth;
  return ticks.map(time => ({ time, label: format(time) }));
}
