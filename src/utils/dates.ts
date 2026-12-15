export function getTodayDateString(): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function getDefaultEndDateTimeString(daysAhead = 30): string {
  const d = new Date();
  d.setDate(d.getDate() + daysAhead);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}T10:00`;
}

export function formatArabicDate(dateStr: string): string {
  if (!dateStr) return '';
  const parts = dateStr.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return dateStr;
  const d = new Date(parts[0], parts[1] - 1, parts[2]);
  return new Intl.DateTimeFormat('ar-EG', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(d);
}

export function formatArabicDateTime(dateTimeStr: string): string {
  if (!dateTimeStr) return '';
  const [datePart, timePart] = dateTimeStr.split('T');
  if (!datePart || !timePart) return dateTimeStr;
  const [y, m, d] = datePart.split('-').map(Number);
  const [hh, mm] = timePart.split(':').map(Number);
  if ([y, m, d, hh, mm].some(Number.isNaN)) return dateTimeStr;
  const dt = new Date(y, m - 1, d, hh, mm);
  return new Intl.DateTimeFormat('ar-EG', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(dt);
}

export function parseLocalDateTime(dateStr: string, timeStr = '00:00'): Date {
  const [y, m, d] = dateStr.split('-').map(Number);
  const [hh, mm] = timeStr.split(':').map(Number);
  return new Date(y, (m || 1) - 1, d || 1, hh || 0, mm || 0, 0, 0);
}

export function getSubscriptionRemainingText(endDateTime: string, nowMs: number): {
  label: string;
  isExpired: boolean;
  isUrgent: boolean;
} {
  const [datePart, timePart] = endDateTime.split('T');
  if (!datePart || !timePart) {
    return { label: 'غير محدد', isExpired: false, isUrgent: false };
  }
  const endMs = parseLocalDateTime(datePart, timePart).getTime();
  const diffMs = endMs - nowMs;

  if (diffMs <= 0) {
    const agoHours = Math.floor(Math.abs(diffMs) / (1000 * 60 * 60));
    if (agoHours < 24) {
      return { label: agoHours <= 1 ? 'انتهى الآن' : `انتهى منذ ${agoHours} ساعة`, isExpired: true, isUrgent: true };
    }
    const agoDays = Math.floor(agoHours / 24);
    return { label: `منتهي منذ ${agoDays} يوم`, isExpired: true, isUrgent: true };
  }

  const totalMinutes = Math.floor(diffMs / (1000 * 60));
  const totalHours = Math.floor(totalMinutes / 60);
  const totalDays = Math.floor(totalHours / 24);

  if (totalDays >= 1) {
    return {
      label: `متبقي ${totalDays} يوم`,
      isExpired: false,
      isUrgent: totalDays <= 3,
    };
  }
  if (totalHours >= 1) {
    const remMins = totalMinutes % 60;
    return {
      label: remMins > 0 ? `متبقي ${totalHours} س و ${remMins} د` : `متبقي ${totalHours} ساعة`,
      isExpired: false,
      isUrgent: true,
    };
  }
  return {
    label: totalMinutes <= 1 ? 'أقل من دقيقة' : `متبقي ${totalMinutes} دقيقة`,
    isExpired: false,
    isUrgent: true,
  };
}

export interface CalendarCell {
  dateStr: string;
  dayNumber: number;
  inCurrentMonth: boolean;
}

export function buildMonthGrid(year: number, monthIndex: number): CalendarCell[] {
  // Week starts Saturday (6 in JS getDay()) for Arabic calendars
  const firstDay = new Date(year, monthIndex, 1);
  const jsDay = firstDay.getDay(); // 0=Sun..6=Sat
  const offset = (jsDay + 1) % 7; // Sat=0, Sun=1, Mon=2, Tue=3, Wed=4, Thu=5, Fri=6

  const start = new Date(year, monthIndex, 1 - offset);
  const cells: CalendarCell[] = [];

  for (let i = 0; i < 42; i++) {
    const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    cells.push({
      dateStr: `${y}-${m}-${day}`,
      dayNumber: d.getDate(),
      inCurrentMonth: d.getMonth() === monthIndex,
    });
  }
  return cells;
}

export const ARABIC_WEEKDAYS = ['السبت', 'الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة'];
export const ARABIC_WEEKDAYS_SHORT = ['س', 'ح', 'ن', 'ث', 'ر', 'خ', 'ج'];
