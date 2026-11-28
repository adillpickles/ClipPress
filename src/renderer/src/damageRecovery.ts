// A recording with a few damaged frames (common in game recordings: a packet lost while the PC was busy) makes
// Chromium's player stop with a decode error, and the editor used to give up and fall back to its slow preview. The
// player can carry on from the next keyframe after the damage once it's reloaded (checked on damaged copies of real
// recordings: playing again 16–43 ms later), so the picture stays sharp and nothing is written next to the recording.

/** Where to try starting again after a decode error at `errorTime`: the next keyframes after it, nearest first. */
export function getResumeTimes({ keyframes, errorTime, duration, max = 6 }: { keyframes: number[], errorTime: number, duration: number, max?: number }) {
  const limit = Number.isFinite(duration) ? duration : Infinity;
  const after = keyframes.filter((time) => time > errorTime + 0.01 && time < limit).sort((a, b) => a - b);
  if (after.length > 0) return after.slice(0, max);
  // No keyframes could be read: game recordings have one about every second.
  const times: number[] = [];
  for (let time = Math.floor(errorTime) + 1; times.length < max && time < limit; time += 1) times.push(time);
  return times;
}

export interface DamagedStretch { from: number, to: number }

/** Adds a stretch the player can't show, joining it with any it touches. Sorted by start. */
export function addDamagedStretch(stretches: DamagedStretch[], stretch: DamagedStretch) {
  const all = [...stretches, stretch].sort((a, b) => a.from - b.from);
  const merged: DamagedStretch[] = [];
  for (const s of all) {
    const last = merged.at(-1);
    if (last != null && s.from <= last.to) last.to = Math.max(last.to, s.to);
    else merged.push({ ...s });
  }
  return merged;
}

/** A seek into a known damaged stretch goes to its end, where the picture can be shown. */
export function getSeekTimeAvoidingDamage(stretches: DamagedStretch[], time: number) {
  const hit = stretches.find((s) => time >= s.from && time < s.to);
  return hit != null ? hit.to : time;
}

/** Recoveries allowed in a short while; past that, the file isn't a few damaged frames and the old fallback takes over. */
export function createRecoveryBudget({ max = 30, windowMs = 10_000 }: { max?: number, windowMs?: number } = {}) {
  let times: number[] = [];
  return {
    take(now: number) {
      times = times.filter((t) => now - t < windowMs);
      if (times.length >= max) return false;
      times.push(now);
      return true;
    },
    reset() { times = []; },
  };
}

/** Loads the player again and shows `time`. False if the frame there can't be decoded either (or it took too long). */
export function reloadAt(video: HTMLVideoElement, time: number, timeoutMs = 5000) {
  return new Promise<boolean>((resolve) => {
    const listening = new AbortController();
    const source = video.currentSrc;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = (ok: boolean) => {
      clearTimeout(timer);
      listening.abort();
      resolve(ok);
    };
    const { signal } = listening;
    video.addEventListener('loadedmetadata', () => {
      // Another recording was opened meanwhile: this load is its own, not ours to seek.
      if (video.currentSrc !== source) finish(false);
      // eslint-disable-next-line no-param-reassign
      else video.currentTime = time;
    }, { signal });
    video.addEventListener('seeked', () => finish(video.error == null && video.currentSrc === source), { signal });
    video.addEventListener('error', () => finish(false), { signal });
    timer = setTimeout(() => finish(false), timeoutMs);
    video.load();
  });
}
