import type { RefObject } from 'react';
import { useEffect, useRef } from 'react';

import type { AddedSound } from '../types';
import type { ExportedClipTime } from '../addedSounds';
import { getAddedSoundFactor, getQuietFactorAt, getSoundFileTime } from '../addedSounds';

const { pathToFileURL } = window.require('url');

/** Further apart than this, the sound jumps to where the video is; closer, it plays on (a jump is heard). */
const maxDrift = 0.15;

/**
 * Plays the sounds added under the video along with it (Beta 7): each from where it is in the finished video, at the
 * clip's pace (straight through, not slowed with a slowed clip), at its volume and quiet stretches. Silent in the
 * grey between clips, and paused with the video.
 */
export default function useAddedSoundsPreview({ sounds, clips, videoRef, playing, getPlayingClip }: {
  sounds: readonly AddedSound[],
  clips: readonly ExportedClipTime[],
  videoRef: RefObject<HTMLVideoElement>,
  playing: boolean,
  /** The clip being played (a copied clip is in the export twice), and clips that aren't playing where they lie. */
  getPlayingClip: () => { segId: string | undefined, notClips?: ReadonlySet<string> | undefined },
}) {
  // One player per file, kept while the file is on the lane.
  const playersRef = useRef(new Map<string, HTMLAudioElement>());
  const latestRef = useRef({ sounds, clips, getPlayingClip });
  useEffect(() => {
    latestRef.current = { sounds, clips, getPlayingClip };
  }, [clips, getPlayingClip, sounds]);

  useEffect(() => {
    const players = playersRef.current;
    const ids = new Set(sounds.map((sound) => sound.soundId));
    sounds.forEach((sound) => {
      const existing = players.get(sound.soundId);
      const src = pathToFileURL(sound.path).href;
      if (existing != null && existing.src === src) return;
      existing?.pause();
      const player = new Audio(src);
      player.preload = 'auto';
      players.set(sound.soundId, player);
    });
    players.forEach((player, soundId) => {
      if (ids.has(soundId)) return;
      player.pause();
      player.removeAttribute('src');
      player.load();
      players.delete(soundId);
    });
  }, [sounds]);

  // Gone with the editor: nothing keeps playing.
  useEffect(() => () => {
    playersRef.current.forEach((player) => {
      player.pause();
      player.removeAttribute('src');
    });
    playersRef.current.clear();
  }, []);

  useEffect(() => {
    const video = videoRef.current;
    const players = playersRef.current;
    if (!playing || video == null || sounds.length === 0) {
      players.forEach((player) => player.pause());
      return undefined;
    }
    let frame = 0;
    const follow = () => {
      frame = requestAnimationFrame(follow);
      const latest = latestRef.current;
      const time = video.currentTime;
      const { segId, notClips } = latest.getPlayingClip();
      const inClip = (clip: ExportedClipTime) => time >= clip.start - 1e-6 && time < clip.end;
      const clip = (segId != null ? latest.clips.find((candidate) => candidate.segId === segId && inClip(candidate)) : undefined)
        ?? latest.clips.find((candidate) => inClip(candidate) && notClips?.has(candidate.segId) !== true);
      latest.sounds.forEach((sound) => {
        const player = players.get(sound.soundId);
        if (player == null) return;
        const outputTime = clip != null ? clip.outStart + ((time - clip.start) / clip.speed) : undefined;
        const fileTime = outputTime != null && !video.paused ? getSoundFileTime(sound, outputTime) : undefined;
        if (fileTime == null) {
          if (!player.paused) player.pause();
          return;
        }
        player.muted = video.muted;
        player.volume = Math.min(1, video.volume * getAddedSoundFactor(sound) * getQuietFactorAt(sound.quiet, fileTime));
        // The finished video's pace: a clip slowed to 50% plays at half speed in the recording, but the sound runs on.
        const rate = Math.min(16, Math.max(0.0625, video.playbackRate / clip!.speed));
        if (Math.abs(player.playbackRate - rate) > 1e-3) player.playbackRate = rate;
        if (player.paused || Math.abs(player.currentTime - fileTime) > maxDrift) player.currentTime = fileTime;
        if (player.paused) player.play().catch(() => undefined);
      });
    };
    frame = requestAnimationFrame(follow);
    return () => {
      cancelAnimationFrame(frame);
      players.forEach((player) => player.pause());
    };
  }, [playing, sounds.length, videoRef]);
}
