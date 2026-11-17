/**
 * The one date of the app for people (design record: "Escrita pela IA local em 3 nov"): the day and
 * month as the language says them without filler words or points ("3 nov" in pt-BR, "Nov 3" in
 * English), the year only when it is not the current one. Home, History, Ask and the note page
 * all read their dates through here.
 */
export function shortDate(locale: string, at: Date, now?: Date): string {
  const withYear = now !== undefined && at.getFullYear() !== now.getFullYear();
  return new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "short",
    ...(withYear ? { year: "numeric" } : {})
  })
    .formatToParts(at)
    .filter((part) => part.type === "day" || part.type === "month" || part.type === "year")
    .map((part) => part.value.replace(/\.$/u, ""))
    .join(" ");
}

/** The time of day, "01:26". */
export function timeOfDay(locale: string, at: Date): string {
  return new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" }).format(at);
}

/** "12 nov, 01:26"; "12 nov 2025, 01:26" in another year. */
export function dateTime(locale: string, at: Date, now: Date): string {
  return `${shortDate(locale, at, now)}, ${timeOfDay(locale, at)}`;
}
