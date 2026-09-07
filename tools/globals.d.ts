/**
 * The checks run under Node, but the project deliberately keeps @types/node out
 * of the dependency tree: src/ must never reach for a Node API, and having the
 * types available is how that rule gets broken by accident. Declaring the one
 * global the harnesses actually use keeps tools/ typechecked without opening
 * that door.
 */
declare const process: { exit(code?: number): never };
