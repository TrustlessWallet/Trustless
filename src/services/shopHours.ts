export const weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const months = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');
const pad = (n: number) => String(n).padStart(2, '0');
export const time = (d: Date) => pad(d.getHours()) + ':' + pad(d.getMinutes());
export const dateLabel = (d: Date) => [d.getFullYear(), months[d.getMonth()], pad(d.getDate())].join(' ');

export function dayLabel(days: string[]) {
  const selected = weekdays.filter((day) => days.includes(day));
  const first = selected[0];
  const last = selected[selected.length - 1];
  if (selected.length > 2 && weekdays.indexOf(last) - weekdays.indexOf(first) === selected.length - 1) {
    return first.slice(0, 2) + '-' + last.slice(0, 2);
  }
  return selected.map((day) => day.slice(0, 2)).join(',');
}

// Keep the editable draft multiline. Only the API needs semicolon-separated rules.
export function submittedHours(value: string) {
  return value
    .split(/\r?\n/)
    .map((line) => line.trim().replace(/;$/, ''))
    .filter(Boolean)
    .join('; ');
}

export function addHours(value: string, selector: string, interval: string) {
  const lines = value.trim() ? value.trim().split('\n') : [];
  const prefix = selector + ' ';
  const index = lines.findIndex(
    (line) =>
      (selector === 'Mo-Su' && line === '24/7') ||
      (line.startsWith(prefix) &&
        /^(off|\d\d:\d\d-\d\d:\d\d(,\d\d:\d\d-\d\d:\d\d)*)$/.test(line.slice(prefix.length)))
  );
  const allDay = '00:00-24:00';
  const rule = selector === 'Mo-Su' && interval === allDay ? '24/7' : prefix + interval;
  if (index >= 0) {
    const previous = lines[index] === '24/7' ? allDay : lines[index].slice(prefix.length);
    // Separate rules for the same days override each other. Combine split shifts instead.
    if ([previous, interval].some((part) => part === 'off' || part === allDay)) lines[index] = rule;
    else lines[index] = prefix + [...new Set([...previous.split(','), interval])].sort().join(',');
  } else {
    // A one-off holiday must take precedence even when regular hours are added later.
    const exception = lines.findIndex((line) => /^\d{4} [A-Z][a-z]{2} \d{2} /.test(line));
    if (exception >= 0 && !/^\d/.test(selector)) lines.splice(exception, 0, rule);
    else lines.push(rule);
  }
  return lines.join('\n');
}
