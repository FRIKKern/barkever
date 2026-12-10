const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const ms = (iso) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10));
const dayDiff = (a, b) => Math.round((ms(b) - ms(a)) / 864e5);
const fmtDay = (iso) => `${new Date(ms(iso)).getUTCDate()} ${MONTHS[new Date(ms(iso)).getUTCMonth()]}`;
const fmtDate = (iso) => `${DAYS[new Date(ms(iso)).getUTCDay()]} ${fmtDay(iso)}`;
const isoAdd = (iso, days) => new Date(ms(iso) + days * 864e5).toISOString().slice(0, 10);
const span = dayDiff(D.from, D.to);
const pos = (iso) => (dayDiff(D.from, iso) / span) * 100;

function ago(iso) {
  const d = dayDiff(iso, D.today);
  if (d === 0) return "today";
  if (d === 1) return "yesterday";
  if (d === -1) return "tomorrow";
  return d > 0 ? `${d} days ago` : `in ${-d} days`;
}

function isoWeek(iso) {
  const t = new Date(ms(iso));
  const thu = new Date(t.getTime() + (3 - ((t.getUTCDay() + 6) % 7)) * 864e5);
  const jan4 = new Date(Date.UTC(thu.getUTCFullYear(), 0, 4));
  return 1 + Math.round(((thu - jan4) / 864e5 - 3 + ((jan4.getUTCDay() + 6) % 7)) / 7);
}
