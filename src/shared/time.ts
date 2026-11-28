// Time helpers used by both the server and the screen.

// Whole minutes from one ISO time to another.
export const minutesBetween = (from: string, to: string) =>
  Math.round((Date.parse(to) - Date.parse(from)) / 60_000)

// "45m", "4h 0m", or "no data".
export const fmtAge = (min: number | null) =>
  min === null ? 'no data' : min < 60 ? `${min}m` : `${Math.floor(min / 60)}h ${min % 60}m`
