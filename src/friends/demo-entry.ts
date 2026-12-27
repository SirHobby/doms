/** The way into the demo. load.ts imports this, and only in the demo build. */
import type { FriendsClient } from "./client";
import { DemoBar } from "./demo-bar";
import { DemoClient, RECOVERY_CODE } from "./demo-client";
import { drawDemoFaces } from "./demo-faces";
import { everyday } from "./demo-scenarios";
import type { PageExtra } from "./friends";

type Fault = "throw" | "reject" | "hang";

export interface DemoTools {
  client: DemoClient;
  /** What goes wrong when a method is called. "*" is every method. */
  faults: Map<string, Fault>;
  recoveryCode: string;
  /** Everything as it was, with the usual friends. */
  reset: () => void;
}

declare global {
  interface Window {
    /** For the checks, which drive the real app from outside. */
    domsDemo?: DemoTools;
  }
}

/** Shorter than the real limit, so "never answers" can be sat through. */
const ANSWER_WITHIN_MS = 6_000;

export function demoService(wasOn: boolean): {
  client: FriendsClient;
  pageExtra: PageExtra;
  answerWithinMs: number;
} {
  const client = new DemoClient();
  const faults = new Map<string, Fault>();
  window.domsDemo = {
    client,
    faults,
    recoveryCode: RECOVERY_CODE,
    reset: () => {
      faults.clear();
      everyday(client);
    },
  };
  // Already turned on before a restart, so there is somebody to come back to.
  if (wasOn) everyday(client);
  void drawDemoFaces(client);

  const breakable = new Proxy(client, {
    get(target, name) {
      const value: unknown = Reflect.get(target, name, target);
      if (typeof value !== "function" || typeof name !== "string") return value;
      const fault = faults.get(name) ?? faults.get("*");
      if (!fault) return value.bind(target) as unknown;
      return () => {
        if (fault === "hang") return new Promise(() => undefined);
        const error = new Error(`demo fault in ${name}`);
        if (fault === "reject") return Promise.reject(error);
        throw error;
      };
    },
  });

  return {
    client: breakable,
    answerWithinMs: ANSWER_WITHIN_MS,
    pageExtra: (host, page) =>
      new DemoBar(host, page, {
        client,
        sabotage: (how) => {
          faults.set("*", how);
        },
        repair: () => {
          faults.clear();
        },
      }),
  };
}
