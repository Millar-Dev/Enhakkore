/**
 * The product's day is East Africa Time (UTC+3, no daylight saving): the pages,
 * Discover, Explore and Predictions count days that way. A picked day
 * (YYYY-MM-DD) runs from 00:00 to 23:59:59.999 EAT. Read as a UTC day it runs
 * from 03:00 that day to 02:59 the next night, so whatever happens between
 * midnight and 3am lands on the day before.
 */
const EAT_OFFSET_MS = 3 * 3600_000;

/** Exactly a day as YYYY-MM-DD (a date input's value), nothing before or after it. */
export const isPlainDay = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value);

/** The East Africa date (YYYY-MM-DD) at an instant: pass Date.now(), so tests can fix the clock. */
export const eatDate = (now: number) => new Date(now + EAT_OFFSET_MS).toISOString().slice(0, 10);

/** The moment a day (YYYY-MM-DD) starts in East Africa: 00:00 EAT, 21:00 UTC the day before. */
export const eatDayStart = (day: string) => new Date(`${day}T00:00:00+03:00`);

/** The last millisecond of a day (YYYY-MM-DD) in East Africa: 23:59:59.999 EAT. */
export const eatDayEnd = (day: string) => new Date(`${day}T23:59:59.999+03:00`);

/**
 * When a date-only deadline (stored as midnight UTC of the picked day, as date fields
 * are) has passed: at the end of that day in East Africa, 23:59:59.999 EAT. The trip
 * page and the application must agree, so both use this.
 */
export const plainDayEndEat = (stored: Date | string) => new Date(new Date(stored).getTime() + 24 * 3600_000 - EAT_OFFSET_MS - 1);
