/**
 * Each friend's posts are numbered 1, 2, 3... per device, inside the encryption.
 * From the numbers alone a reader can drop repeats, put things back in order and
 * notice that something never arrived, without believing the server about any of
 * it. It is the sliding window IPsec and DTLS use.
 */

/** One device of one friend. */
export interface StreamState {
  /** A random number the device picked. Not a time: that would say when it was set up. */
  stream: number;
  top: number;
  /** Numbers below `top` that never came. */
  missing: number[];
}

export interface ReplayState {
  streams: StreamState[];
  /** Streams dropped to make room. They must not come back and start over. */
  gone: number[];
}

/** Devices may be replaced now and then. More than this many at once is not a person. */
const MAX_STREAMS = 12;
const MAX_GONE = 200;
const MAX_MISSING = 64;
export const MAX_STREAM = 2 ** 48;

export function newReplayState(): ReplayState {
  return { streams: [], gone: [] };
}

/** True if this is new. Records it, so asking twice gives false the second time. */
export function admit(state: ReplayState, stream: number, counter: number, options: { firstSeenIsStart: boolean }): boolean {
  if (state.gone.includes(stream)) return false;
  let entry = state.streams.find((item) => item.stream === stream);
  if (entry === undefined) {
    // On a device that was added later we have no idea what came before, so an
    // unknown stream starts wherever it starts instead of crying "missing".
    entry = { stream, top: options.firstSeenIsStart ? counter - 1 : 0, missing: [] };
  }
  // The one heard from last goes to the back, so the quietest is dropped first.
  state.streams = [...state.streams.filter((item) => item.stream !== stream), entry];
  while (state.streams.length > MAX_STREAMS) {
    const dropped = state.streams.shift();
    if (dropped !== undefined) state.gone = [...state.gone, dropped.stream].slice(-MAX_GONE);
  }
  if (counter > entry.top) {
    for (let n = Math.max(entry.top + 1, counter - MAX_MISSING); n < counter; n++) entry.missing.push(n);
    entry.missing = entry.missing.slice(-MAX_MISSING);
    entry.top = counter;
    return true;
  }
  const at = entry.missing.indexOf(counter);
  if (at === -1) return false;
  entry.missing.splice(at, 1);
  return true;
}

/** The author says this one was deleted, so stop reporting it as missing. */
export function excuse(state: ReplayState, stream: number, counter: number): void {
  const entry = state.streams.find((item) => item.stream === stream);
  if (entry !== undefined) entry.missing = entry.missing.filter((n) => n !== counter);
}

export function missingCount(state: ReplayState): number {
  return state.streams.reduce((sum, entry) => sum + entry.missing.length, 0);
}
