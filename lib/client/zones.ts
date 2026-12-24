/* The time zones a person here lives in, by the names people use for them. */

export const ZONES: [id: string, name: string][] = [
  ["America/Los_Angeles", "Pacific time"],
  ["America/Denver", "Mountain time"],
  ["America/Phoenix", "Arizona time"],
  ["America/Chicago", "Central time"],
  ["America/New_York", "Eastern time"],
  ["Pacific/Honolulu", "Hawaii time"],
  ["America/Anchorage", "Alaska time"],
  ["Asia/Taipei", "Taipei time"],
  ["Asia/Manila", "Manila time"],
];

/** "Pacific time" for America/Los_Angeles. A zone that is not on the list is named after its city. */
export function zoneName(tz: string): string {
  return ZONES.find(([id]) => id === tz)?.[1] ?? `${(tz.split("/").pop() ?? tz).replace(/_/g, " ")} time`;
}

/** What a clock in this zone shows in winter and in summer. */
function clockIn(tz: string, year: number): string {
  const read = new Intl.DateTimeFormat("en-US", { timeZone: tz, dateStyle: "short", timeStyle: "short" });
  return [0, 6].map((month) => read.format(new Date(Date.UTC(year, month, 15, 12)))).join();
}

/**
 * The zone of this device when its clock differs from the one of the account, by the id on the list that keeps the
 * same time: Detroit is Eastern time. Null when both show the same time, when the device does not say, or when no zone
 * on the list keeps the device's time (someone travelling is not asked).
 */
export function otherZone(account: string, device: string | undefined, year = new Date().getFullYear()): string | null {
  if (!device || device === account) return null;
  try {
    const here = clockIn(device, year);
    if (here === clockIn(account, year)) return null;
    return ZONES.find(([id]) => clockIn(id, year) === here)?.[0] ?? null;
  } catch {
    return null;
  }
}
