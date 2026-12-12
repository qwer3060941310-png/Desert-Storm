// Real progress of the first launch.
//
// The two subpackages are downloaded as one package each and report their
// byte progress; the main package assets are decoded one by one. Both are
// folded into a single number: the ratio of finished files, so the loading
// bar follows the real download instead of a timer.
const { BOOT_GROUPS, BOOT_FILE_COUNT } = require('./boot-manifest.js');

class BootProgress {
  constructor() {
    this.listeners = [];
    this.reset();
  }

  reset() {
    this.done = {};
    for (const group of Object.keys(BOOT_GROUPS)) this.done[group] = 0;
    this.notify();
  }

  // A subpackage download reports bytes: the finished files are counted from
  // the file sizes, so the bar moves with the actual download.
  reportBytes(group, written, expected) {
    const files = BOOT_GROUPS[group];
    if (!files) return;
    const total = files.reduce((n, f) => n + f[1], 0);
    const ratio = expected > 0 ? Math.min(1, written / expected) : (written > 0 ? 1 : 0);
    const target = ratio * total;
    let acc = 0;
    let count = 0;
    for (const [, size] of files) {
      const next = acc + size;
      if (next <= target) { count += 1; acc = next; continue; }
      count += size > 0 ? Math.max(0, (target - acc) / size) : 0;
      break;
    }
    if (count > this.done[group]) {
      this.done[group] = Math.min(files.length, count);
      this.notify();
    }
  }

  // One file of a group is ready (decoded or read).
  reportFile(group) {
    const files = BOOT_GROUPS[group];
    if (!files) return;
    if (this.done[group] < files.length) {
      this.done[group] += 1;
      this.notify();
    }
  }

  // The whole package arrived: every file of the group is finished. WeChat
  // does not always report the last progress callback, so a finished
  // download has to close the group itself.
  reportGroup(group) {
    const files = BOOT_GROUPS[group];
    if (!files) return;
    if (this.done[group] < files.length) {
      this.done[group] = files.length;
      this.notify();
    }
  }

  ratio() {
    let sum = 0;
    for (const group of Object.keys(this.done)) sum += this.done[group];
    return Math.max(0, Math.min(1, sum / BOOT_FILE_COUNT));
  }

  onChange(listener) {
    if (typeof listener === 'function') this.listeners.push(listener);
    return listener;
  }

  notify() {
    const r = this.ratio();
    for (const l of this.listeners) {
      try { l(r); } catch (e) { /* a broken listener must not break the boot */ }
    }
  }
}

const bootProgress = new BootProgress();

module.exports = { BootProgress, bootProgress, BOOT_GROUPS, BOOT_FILE_COUNT };
