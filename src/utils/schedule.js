const config = require('../config');

const TIME_ZONE = 'Europe/Rome';

const formatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: TIME_ZONE,
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
  hour: 'numeric',
  hourCycle: 'h23',
  weekday: 'short',
});

const romeParts = (date) => {
  const parts = Object.fromEntries(formatter.formatToParts(date).map((part) => [part.type, part.value]));
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour),
    weekday: parts.weekday,
  };
};

const easterSunday = (year) => {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return { month, day };
};

const FIXED_HOLIDAYS = {
  '1-1': 'Capodanno',
  '6-1': 'Epifania',
  '25-4': 'Festa della Liberazione',
  '1-5': 'Festa dei Lavoratori',
  '2-6': 'Festa della Repubblica',
  '15-8': 'Ferragosto',
  '1-11': 'Ognissanti',
  '8-12': 'Immacolata Concezione',
  '25-12': 'Natale',
  '26-12': 'Santo Stefano',
};

const holidayName = ({ year, month, day, weekday }) => {
  const fixed = FIXED_HOLIDAYS[`${day}-${month}`];
  if (fixed) return fixed;

  const easter = easterSunday(year);
  if (easter.month === month && easter.day === day) return 'Pasqua';

  const monday = new Date(Date.UTC(year, easter.month - 1, easter.day + 1));
  if (monday.getUTCMonth() + 1 === month && monday.getUTCDate() === day) return 'Lunedì dell\'Angelo';

  if (weekday === 'Sun') return 'Domenica';
  return null;
};

const inRange = (hour, [start, end]) =>
  start < end ? hour >= start && hour < end : hour >= start || hour < end;

const hourLabel = (hour) => `${String(hour % 24).padStart(2, '0')}:00`;

const evaluate = (date = new Date()) => {
  const cfg = config.tickets.schedule;
  const parts = romeParts(date);
  const holiday = holidayName(parts);

  const blockRange = cfg.blockRanges.find((range) => inRange(parts.hour, range));
  if (blockRange) {
    return { mode: 'block', holiday, reopenHour: blockRange[1] };
  }

  const warnRange = cfg.warnRanges.find((range) => inRange(parts.hour, range));
  if (warnRange) return { mode: 'warn', holiday, reason: 'hours' };

  if (holiday && cfg.warnOnHolidays) return { mode: 'warn', holiday, reason: 'holiday' };

  return { mode: 'open', holiday };
};

const describeRanges = (ranges) => ranges.map(([start, end]) => `${hourLabel(start)}–${hourLabel(end)}`).join(', ');

module.exports = { evaluate, hourLabel, describeRanges, romeParts, holidayName };
