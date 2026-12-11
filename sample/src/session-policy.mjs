const minute = 60_000;
const maximumAge = 12 * 60 * minute;
const maximumInactivity = 30 * minute;

export function isExpired({ startedAt, lastActiveAt }, now) {
  return now - startedAt >= maximumAge || now - lastActiveAt >= maximumInactivity;
}
