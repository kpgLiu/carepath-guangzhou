import type { Locale } from "./copy";

export function bookingDateTime(value: string, locale: Locale): string {
  return new Intl.DateTimeFormat(locale, {
    timeZone: "Asia/Shanghai", dateStyle: "medium", timeStyle: "short", hourCycle: "h23",
  }).format(new Date(value));
}

export function bookingInterval(start: string, end: string, locale: Locale): string {
  return `${bookingDateTime(start, locale)} – ${bookingDateTime(end, locale)}`;
}

export function validFutureBooking(start: string, end: string): boolean {
  const startTime = Date.parse(start);
  const length = Date.parse(end) - startTime;
  return startTime > Date.now() && length > 0 && length <= 8 * 60 * 60 * 1000;
}
