/** Signed calls to the server, and what to do when they fail. */
import { dayOf, HEADER, REQUEST_PURPOSE, requestBytes, sign } from "./auth";
import { randomBytes, toBase64Url, utf8, type Bytes } from "./bytes";
import { codeFor, FriendsError, type Code } from "./errors";
import { DAY_MS, MAX_EPOCH, MAX_REPLY_CHARS, PROTOCOL_VERSION } from "./limits";
import { fields, int, oneOf, parseJson, token, type Fields } from "./shape";
import { PEOPLE_CHARS } from "./sizes";
import { opPath, WIRE_ERRORS, type Op, type WireError } from "./wire";

export interface HttpRequest {
  url: string;
  method: "POST";
  headers: Record<string, string>;
  body: string;
}

/** Obsidian's requestUrl fits this. Resolve for any status, reject only if there was no reply. */
export type Transport = (request: HttpRequest) => Promise<{ status: number; text: string }>;

export interface LinkOptions {
  server: string;
  transport: Transport;
  now: () => number;
  /** Default 20 seconds. requestUrl has no limit of its own. */
  timeoutMs?: number;
}

/** Kept with the stored state, so restarting the app does not restart the retries. */
export interface Backoff {
  retryAt: number;
  failures: number;
  code: Code;
}

/** Who is calling: one device, for one account. */
export interface Caller {
  account: string;
  pub: Bytes;
  key: CryptoKey;
}

export class WireFailure extends Error {
  readonly now: number | null;
  readonly bits: number | null;
  readonly after: number | null;
  /** With "stale": what is there now, so nobody has to ask again. */
  readonly rev: number | null;
  readonly blob: string | null;
  /** And the keys it is sealed with. */
  readonly epoch: number | null;

  constructor(
    readonly error: WireError,
    details: Fields | null,
  ) {
    super(error);
    const number = (key: string, max: number): number | null => int(details?.get(key), 0, max);
    this.now = number("now", Number.MAX_SAFE_INTEGER);
    this.bits = number("bits", 256);
    this.after = number("after", 2 * 86_400);
    this.rev = number("rev", Number.MAX_SAFE_INTEGER);
    this.blob = token(details?.get("blob"), PEOPLE_CHARS);
    this.epoch = number("epoch", MAX_EPOCH);
  }
}

export interface CallOptions {
  /** The app's own refresh, not a person. It backs off after a failure. */
  auto?: boolean;
  /**
   * Sent even on a day that is used up. For what cannot wait until tomorrow when
   * somebody has your phone. The server may still take it, though it refused others.
   */
  urgent?: boolean;
}

const FIRST_RETRY_MS = 30_000;
const MAX_RETRY_MS = 6 * 3_600_000;
/** Off by more than this and the workout dates would be wrong as well, so the user has to know. */
const MAX_SKEW_MS = DAY_MS / 2;

/** A mistake in the app, not something a user can cause. So it throws plainly, before anything is made or stored. */
export function checkServer(server: string): string {
  const url = new URL(server);
  const local = url.hostname === "127.0.0.1" || url.hostname === "localhost";
  if (url.protocol !== "https:" && !(local && url.protocol === "http:")) throw new Error("https only");
  return url.origin;
}

export class Link {
  private readonly origin: string;
  /** Server time minus ours, learned when the server refuses our clock. */
  private skew = 0;

  constructor(
    private readonly options: LinkOptions,
    private readonly caller: Caller,
    private readonly backoff: Backoff,
  ) {
    this.origin = checkServer(options.server);
  }

  /** Our best idea of the real time. */
  time(): number {
    return Math.round(this.options.now() + this.skew);
  }

  /**
   * `reply` lists exactly what a good answer holds. Throws FriendsError, or
   * WireFailure for the three refusals the caller has to act on itself.
   */
  async call(op: Op, body: unknown, reply: readonly string[] = [], options: CallOptions = {}): Promise<Fields> {
    const now = this.options.now();
    if (options.urgent === true && now < this.backoff.retryAt && this.backoff.code === "daily_limit") {
      // However this one ends, the day is used up for everything else, which goes on waiting.
      const wait = { ...this.backoff };
      try {
        return await this.exchange(op, body, reply);
      } finally {
        Object.assign(this.backoff, wait);
      }
    }
    // Someone tapping "try again" may, at once. Only the app's own retries wait,
    // except when the day's allowance is gone and asking cannot help.
    if (now < this.backoff.retryAt && (options.auto === true || this.backoff.code === "daily_limit")) {
      throw new FriendsError(this.backoff.code, Math.ceil((this.backoff.retryAt - now) / 1000));
    }
    return this.exchange(op, body, reply);
  }

  private async exchange(op: Op, body: unknown, reply: readonly string[]): Promise<Fields> {
    let value: unknown;
    try {
      value = await this.once(op, body);
    } catch (error) {
      if (!(error instanceof WireFailure) || error.error !== "clock" || error.now === null) throw this.translate(error);
      // A phone a few minutes out should just work. One retry, no more.
      const skew = error.now - this.options.now();
      if (Math.abs(skew) > MAX_SKEW_MS) throw new FriendsError("clock_wrong");
      this.skew = skew;
      try {
        value = await this.once(op, body);
      } catch (again) {
        throw this.translate(again);
      }
    }
    const map = fields(value, reply);
    if (map === null) throw this.wait("server_down");
    return map;
  }

  private translate(error: unknown): Error {
    if (error instanceof FriendsError) return error;
    if (!(error instanceof WireFailure)) return this.wait("server_down");
    if (error.error === "work" || error.error === "taken" || error.error === "stale") return error;
    if (error.error === "down" || error.error === "daily" || error.error === "closed") return this.wait(codeFor(error.error));
    return new FriendsError(codeFor(error.error), error.error === "slow" ? (error.after ?? 60) : null);
  }

  private async once(op: Op, body: unknown): Promise<unknown> {
    const text = JSON.stringify(body);
    const path = opPath(op);
    const key = toBase64Url(this.caller.pub);
    const { account } = this.caller;
    const time = this.time();
    const nonce = toBase64Url(randomBytes(16));
    const signed = await requestBytes({ version: PROTOCOL_VERSION, method: "POST", origin: this.origin, path, time, nonce, account, key }, utf8(text));
    const response = await this.send({
      url: this.origin + path,
      method: "POST",
      headers: {
        "content-type": "application/json",
        [HEADER.version]: String(PROTOCOL_VERSION),
        [HEADER.account]: account,
        [HEADER.key]: key,
        [HEADER.time]: String(time),
        [HEADER.nonce]: nonce,
        [HEADER.signature]: toBase64Url(await sign(this.caller.key, REQUEST_PURPOSE, signed)),
      },
      body: text,
    });
    const value = parseJson(response.text, MAX_REPLY_CHARS);
    if (response.status === 200 && value !== null) {
      this.backoff.failures = 0;
      this.backoff.retryAt = 0;
      return value;
    }
    const problem = fields(value, ["e"], ["now", "bits", "after", "rev", "blob", "epoch"]);
    const error = oneOf(problem?.get("e"), WIRE_ERRORS);
    if (error !== null) throw new WireFailure(error, problem);
    // Not our server talking but whatever stands in front of it. Cloudflare says
    // 1027 when the daily allowance is spent and 1015 for its own rate limit,
    // both with status 429. The page itself is never shown.
    if (response.status === 429 && /\b1027\b/.test(response.text.slice(0, 20_000))) throw this.wait("daily_limit");
    if (response.status === 429) throw new FriendsError("rate_limited", 60);
    throw this.wait("server_down");
  }

  private async send(request: HttpRequest): Promise<{ status: number; text: string }> {
    const timedOut = Symbol("timeout");
    let timer: ReturnType<typeof setTimeout> | undefined;
    const clock = new Promise<typeof timedOut>((resolve) => {
      timer = setTimeout(() => {
        resolve(timedOut);
      }, this.options.timeoutMs ?? 20_000);
    });
    const attempt = this.options.transport(request).catch(() => null);
    const result = await Promise.race([attempt, clock]);
    clearTimeout(timer);
    if (result === timedOut) throw this.wait("timeout");
    if (result === null) throw this.wait("offline");
    return result;
  }

  /**
   * Everyone retrying at once is how an outage gets longer. Doubles from 30
   * seconds to 6 hours, with jitter. When the day's allowance is spent, waits for
   * midnight UTC, spread over half an hour.
   */
  private wait(code: Code): FriendsError {
    const now = this.options.now();
    const jitter = (randomBytes(1)[0] ?? 0) / 255;
    this.backoff.failures = Math.min(20, this.backoff.failures + 1);
    this.backoff.code = code;
    const step = Math.min(MAX_RETRY_MS, FIRST_RETRY_MS * 2 ** (this.backoff.failures - 1));
    this.backoff.retryAt =
      code === "daily_limit"
        ? (dayOf(now) + 1) * DAY_MS + Math.round(jitter * 1_800_000)
        : now + Math.round(step * (0.5 + jitter / 2));
    return new FriendsError(code, Math.ceil((this.backoff.retryAt - now) / 1000));
  }
}
