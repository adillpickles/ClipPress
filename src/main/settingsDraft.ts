/**
 * The settings while they are brought up to date at start: read, changed and removed like in the settings file, but in
 * memory, to be written once at the end.
 */
export default class SettingsDraft {
  readonly #settings: Map<string, unknown>;

  #needsBackup = false;

  constructor(settings: Record<string, unknown>) {
    this.#settings = new Map(Object.entries(settings));
  }

  /** Whether the file must be copied before it is replaced. */
  get needsBackup() {
    return this.#needsBackup;
  }

  requestBackup() {
    this.#needsBackup = true;
  }

  // Like the store's own: what the file holds isn't checked, so each use says what it expects.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  get(key: string): any {
    return this.#settings.get(key);
  }

  has(key: string) {
    return this.#settings.has(key);
  }

  /** `undefined`, which a file can't hold, removes it. */
  set(key: string, value: unknown) {
    if (value === undefined) this.#settings.delete(key);
    // Through JSON (not structuredClone, which keeps `undefined` inside an object): as the file would give it back.
    // eslint-disable-next-line unicorn/prefer-structured-clone
    else this.#settings.set(key, JSON.parse(JSON.stringify(value)));
  }

  delete(key: string) {
    this.#settings.delete(key);
  }

  toObject(): Record<string, unknown> {
    return Object.fromEntries(this.#settings);
  }
}
