import { Lang, tr } from './i18n';

export type ScheduleZone = 'Asia/Tokyo' | 'UTC';
export type ScheduleFrequency = 'daily' | 'weekly' | 'hourly' | 'custom';

const minutesPerDay = 24 * 60;
const weekdayNames = {
  ja: ['日', '月', '火', '水', '木', '金', '土'],
  en: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
};

const aliases: Record<string, string> = {
  '@hourly': '0 * * * *',
  '@daily': '0 0 * * *',
  '@midnight': '0 0 * * *',
  '@weekly': '0 0 * * 0',
};

export function scheduleZoneLabel(zone: ScheduleZone, lang: Lang) {
  return zone === 'UTC' ? 'UTC' : tr(lang, '日本時間（JST）', 'Japan Time (JST)');
}

export function scheduleWeekdays(lang: Lang) {
  return weekdayNames[lang].map((label, day) => ({ value: String(day), label }));
}

function shiftTime(totalMinutes: number, weekdays: number[]) {
  const dayOffset = Math.floor(totalMinutes / minutesPerDay);
  const timeOfDay = totalMinutes - dayOffset * minutesPerDay;
  return {
    hour: Math.floor(timeOfDay / 60),
    minute: timeOfDay % 60,
    weekdays: [...new Set(weekdays.map((day) => (day + dayOffset + 7) % 7))].sort((a, b) => a - b),
  };
}

export function scheduleCron(
  frequency: ScheduleFrequency,
  clockTime: string,
  days: string[],
  zone: ScheduleZone,
  customCron: string,
  hourlyMinute: number | string
): string {
  if (frequency === 'custom') return customCron.trim();
  if (frequency === 'hourly') {
    if (typeof hourlyMinute !== 'number' || !Number.isInteger(hourlyMinute) || hourlyMinute < 0 || hourlyMinute > 59) return '';
    return `${hourlyMinute} * * * *`;
  }
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(clockTime)) return '';
  if (frequency === 'weekly' && days.length === 0) return '';

  const [hour, minute] = clockTime.split(':').map(Number);
  const offset = zone === 'Asia/Tokyo' ? 9 * 60 : 0;
  const utc = shiftTime(hour * 60 + minute - offset, days.map(Number));
  return `${utc.minute} ${utc.hour} * * ${frequency === 'weekly' ? utc.weekdays.join(',') : '*'}`;
}

export function describeScheduleTiming(expr: string, zone: ScheduleZone, lang: Lang): string | undefined {
  const trimmed = expr.trim();
  const fields = (aliases[trimmed.toLowerCase()] ?? trimmed).split(/\s+/);
  if (fields.length !== 5) return;
  const [minute, hour, monthDay, month, weekdays] = fields;
  if (!/^\d{1,2}$/.test(minute) || Number(minute) > 59 || monthDay !== '*' || month !== '*') return;
  const minuteText = minute.padStart(2, '0');
  if (hour === '*' && weekdays === '*') {
    return tr(lang, `毎時 ${minuteText}分`, `Every hour at :${minuteText}`);
  }
  if (!/^\d{1,2}$/.test(hour) || Number(hour) > 23) return;
  if (weekdays !== '*' && !/^[0-7](,[0-7])*$/.test(weekdays)) return;

  const days = weekdays === '*' ? [] : weekdays.split(',').map((day) => Number(day) % 7);
  const offset = zone === 'Asia/Tokyo' ? 9 * 60 : 0;
  const time = shiftTime(Number(hour) * 60 + Number(minute) + offset, days);
  const clock = `${String(time.hour).padStart(2, '0')}:${String(time.minute).padStart(2, '0')}`;
  if (!days.length || time.weekdays.length === 7) {
    return tr(lang, `毎日 ${clock}`, `Daily at ${clock}`);
  }
  const names = time.weekdays.map((day) => weekdayNames[lang][day]).join(lang === 'ja' ? '・' : ', ');
  return tr(lang, `毎週 ${names} ${clock}`, `${names} at ${clock}`);
}

export function formatScheduleDate(value: string, zone: ScheduleZone, lang: Lang) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(lang === 'ja' ? 'ja-JP' : 'en-GB', {
    timeZone: zone,
    dateStyle: 'short',
    timeStyle: 'short',
    hourCycle: 'h23',
  }).format(date);
}
