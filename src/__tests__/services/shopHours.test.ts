import { addHours, dayLabel } from '../../services/shopHours';

it('orders selected weekdays without filling gaps', () => {
  expect(dayLabel(['Wed', 'Tue', 'Mon'])).toBe('Mo-We');
  expect(dayLabel(['Sat', 'Fri', 'Mon'])).toBe('Mo,Fr,Sa');
});

it('combines split shifts, keeps exceptions last and avoids duplicate intervals', () => {
  const holiday = '2026 Dec 25 off';
  const afternoon = addHours(holiday, 'Mo-Fr', '14:00-18:00');
  const split = addHours(afternoon, 'Mo-Fr', '09:00-12:00');
  expect(split).toBe('Mo-Fr 09:00-12:00,14:00-18:00\n' + holiday);
  expect(addHours(split, 'Mo-Fr', '09:00-12:00')).toBe(split);
  expect(addHours(split, '2026 Dec 25', '17:00-02:00')).toContain('2026 Dec 25 17:00-02:00');
});

it('handles round-the-clock hours and preserves custom text', () => {
  expect(addHours('', 'Mo-Su', '00:00-24:00')).toBe('24/7');
  expect(addHours('24/7', 'Mo-Su', '08:00-16:00')).toBe('Mo-Su 08:00-16:00');
  expect(addHours('By appointment', 'Su', 'off')).toBe('By appointment\nSu off');
});
