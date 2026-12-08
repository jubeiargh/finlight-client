/**
 * Most event ids one stream remembers for dedupe (contract.md 3.3). It is the default of
 * `dedupeCacheSize` and its upper bound: a larger value is capped to this one.
 */
export const DEDUPE_CACHE_SIZE = 10_000;

/**
 * The dedupe cache of one stream (one logical subscription): the `eventId`s already delivered.
 * The stream keeps one instance across reconnects and rotation and never shares it with another
 * stream. Bounded: when full, the id inserted first is forgotten first. A repeat does not refresh
 * an id's place.
 */
export class EventIdCache {
  readonly #ids = new Set<string>();
  readonly #capacity: number;

  constructor(capacity: number = DEDUPE_CACHE_SIZE) {
    this.#capacity = Math.max(0, Math.min(capacity, DEDUPE_CACHE_SIZE));
  }

  /** Records `id`. Returns `false` when it was recorded already: the frame is a duplicate. */
  add(id: string): boolean {
    if (this.#ids.has(id)) return false;
    if (this.#capacity === 0) return true;
    this.#ids.add(id);
    if (this.#ids.size > this.#capacity) {
      this.#ids.delete(this.#ids.values().next().value as string);
    }
    return true;
  }

  get size(): number {
    return this.#ids.size;
  }

  clear(): void {
    this.#ids.clear();
  }
}
