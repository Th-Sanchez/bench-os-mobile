import type { DayOfWeek } from '@/types/api';

export const DEFAULT_WORKING_DAYS: DayOfWeek[] = [
  'MONDAY',
  'TUESDAY',
  'WEDNESDAY',
  'THURSDAY',
  'FRIDAY',
];

export const WEEKDAY_CHIPS: {
  day: DayOfWeek;
  jsDay: number;
  letterPt: string;
  letterEn: string;
  shortPt: string;
  shortEn: string;
  fullPt: string;
  fullEn: string;
}[] = [
  { day: 'SUNDAY', jsDay: 0, letterPt: 'D', letterEn: 'S', shortPt: 'Dom', shortEn: 'Sun', fullPt: 'Domingo', fullEn: 'Sunday' },
  { day: 'MONDAY', jsDay: 1, letterPt: 'S', letterEn: 'M', shortPt: 'Seg', shortEn: 'Mon', fullPt: 'Segunda-feira', fullEn: 'Monday' },
  { day: 'TUESDAY', jsDay: 2, letterPt: 'T', letterEn: 'T', shortPt: 'Ter', shortEn: 'Tue', fullPt: 'Terça-feira', fullEn: 'Tuesday' },
  { day: 'WEDNESDAY', jsDay: 3, letterPt: 'Q', letterEn: 'W', shortPt: 'Qua', shortEn: 'Wed', fullPt: 'Quarta-feira', fullEn: 'Wednesday' },
  { day: 'THURSDAY', jsDay: 4, letterPt: 'Q', letterEn: 'T', shortPt: 'Qui', shortEn: 'Thu', fullPt: 'Quinta-feira', fullEn: 'Thursday' },
  { day: 'FRIDAY', jsDay: 5, letterPt: 'S', letterEn: 'F', shortPt: 'Sex', shortEn: 'Fri', fullPt: 'Sexta-feira', fullEn: 'Friday' },
  { day: 'SATURDAY', jsDay: 6, letterPt: 'S', letterEn: 'S', shortPt: 'Sáb', shortEn: 'Sat', fullPt: 'Sábado', fullEn: 'Saturday' },
];

const JS_DAY_TO_ENUM: DayOfWeek[] = [
  'SUNDAY',
  'MONDAY',
  'TUESDAY',
  'WEDNESDAY',
  'THURSDAY',
  'FRIDAY',
  'SATURDAY',
];

export function formatIsoToBrDate(iso: string | null | undefined): string {
  if (!iso) return '';
  const match = iso.trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return '';
  return `${match[3]}/${match[2]}/${match[1]}`;
}

export function parseBrDateToIso(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const [y, m, d] = trimmed.split('-').map(Number);
    const check = new Date(y, m - 1, d);
    if (check.getFullYear() === y && check.getMonth() === m - 1 && check.getDate() === d) {
      return trimmed;
    }
    return null;
  }
  const match = trimmed.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (!match) return null;
  const dd = Number(match[1]);
  const mm = Number(match[2]);
  const yyyy = Number(match[3]);
  if (mm < 1 || mm > 12 || dd < 1 || dd > 31 || yyyy < 2000 || yyyy > 2100) return null;
  const check = new Date(yyyy, mm - 1, dd);
  if (check.getFullYear() !== yyyy || check.getMonth() !== mm - 1 || check.getDate() !== dd) {
    return null;
  }
  return `${String(yyyy).padStart(4, '0')}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
}

export function formatLocalIsoDate(date: Date): string {
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export function addWorkingDaysIso(
  workingDaysToAdd: number,
  workingDays?: DayOfWeek[] | null,
  fromDate: Date = new Date()
): string {
  const allowed = new Set<DayOfWeek>(
    workingDays && workingDays.length > 0 ? workingDays : DEFAULT_WORKING_DAYS
  );
  const cursor = new Date(fromDate.getFullYear(), fromDate.getMonth(), fromDate.getDate());
  let remaining = Math.max(0, workingDaysToAdd);
  while (remaining > 0) {
    cursor.setDate(cursor.getDate() + 1);
    if (allowed.has(JS_DAY_TO_ENUM[cursor.getDay()])) {
      remaining--;
    }
  }
  return formatLocalIsoDate(cursor);
}

export function formatWorkingDaysSummary(
  workingDays: DayOfWeek[],
  locale: 'pt-BR' | 'en'
): string {
  const selected = new Set<DayOfWeek>(workingDays);
  if (selected.size === 7) {
    return locale === 'en' ? 'Every day (7d/wk)' : 'Todos os dias';
  }
  const hasMonFri =
    selected.has('MONDAY') &&
    selected.has('TUESDAY') &&
    selected.has('WEDNESDAY') &&
    selected.has('THURSDAY') &&
    selected.has('FRIDAY');

  if (selected.size === 5 && hasMonFri) {
    return locale === 'en' ? 'Mon–Fri' : 'Seg–Sex';
  }
  if (selected.size === 6 && hasMonFri && selected.has('SATURDAY')) {
    return locale === 'en' ? 'Mon–Sat' : 'Seg–Sáb';
  }
  const labels = WEEKDAY_CHIPS.filter((c) => selected.has(c.day)).map((c) =>
    locale === 'en' ? c.shortEn : c.shortPt
  );
  return labels.join(', ');
}
