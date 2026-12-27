/**
 * The one address Friends talks to.
 *
 * In a release the flag below is already gone when the code runs, so there is
 * nothing left that could be set to point somewhere else. Only a local build has
 * another address, and only ever one on the same computer.
 */
const RELEASED = "https://api.doms.fans";

export const SERVER: string =
  typeof DOMS_LOCAL_SERVER === "undefined" ? RELEASED : DOMS_LOCAL_SERVER;
