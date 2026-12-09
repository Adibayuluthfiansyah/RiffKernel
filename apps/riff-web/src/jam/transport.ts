export const MAX_TRACK_BYTES = 256 * 1024 * 1024;
export const MIN_LOOP = 0.5;
export const speeds = [0.5, 0.75, 1, 1.25];

export type Markers = { a: number; b: number } | undefined;

export function loopRange(a: number, b: number, duration: number): Markers {
  if (![a, b, duration].every(Number.isFinite) || a < 0 || b > duration || b - a < MIN_LOOP) return;
  return { a, b };
}

export function position(time: number, duration: number) {
  return Number.isFinite(time) && Number.isFinite(duration) && duration > 0
    ? Math.max(0, Math.min(duration, time))
    : 0;
}

export function seekPosition(time: number, duration: number) {
  const target = position(time, duration);
  // Let the decoder reach EOF naturally. Firefox can report a fatal decode error
  // when a manual seek lands on the boundary of an otherwise valid PCM WAV.
  return target === duration ? duration - Math.min(0.05, duration / 2) : target;
}

export function clock(time: number, precision = false) {
  const value = Math.max(0, Number.isFinite(time) ? time : 0);
  const seconds = Math.floor(value);
  const base = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
  return precision ? `${base}.${Math.floor((value - seconds) * 10 + 1e-8)}` : base;
}
