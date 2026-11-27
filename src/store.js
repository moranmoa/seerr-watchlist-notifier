import fs from 'node:fs';
import path from 'node:path';

/**
 * Tiny JSON file store. Writes go to a temp file first and are then renamed,
 * so a crash mid-write never leaves a half-written file behind.
 */
export class JsonStore {
  constructor(file, defaults) {
    this.file = file;
    this.defaults = defaults;
    this.data = this.#load();
  }

  #load() {
    try {
      const raw = fs.readFileSync(this.file, 'utf8');
      return { ...structuredClone(this.defaults), ...JSON.parse(raw) };
    } catch (err) {
      if (err.code !== 'ENOENT') {
        console.error(`[store] Could not read ${this.file}, using defaults:`, err.message);
      }
      return structuredClone(this.defaults);
    }
  }

  save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2));
    fs.renameSync(tmp, this.file);
  }

  update(patch) {
    Object.assign(this.data, patch);
    this.save();
    return this.data;
  }
}
