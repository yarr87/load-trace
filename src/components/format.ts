export const fmtTime = (iso: string) =>
  new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })

export const fmtDateTime = (iso: string) =>
  new Date(iso).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' })

export const fmtAge = (min: number | null) =>
  min === null ? 'no data' : min < 60 ? `${min}m` : `${Math.floor(min / 60)}h ${min % 60}m`
