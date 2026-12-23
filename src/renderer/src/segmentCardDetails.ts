import type { TFunction } from 'i18next';

import { formatClipLength } from './util/clockTime';
import { dbToPercent, isClipVolumeChanged } from './util/audioGain';
import { hasSegmentCrop } from './segmentCrop';
import { getSegmentSpeed } from './segmentSpeed';
import type { FormatTimecode, SegmentBase } from './types';

const separator = ' · ';

/**
 * The lines under a card's title in the Clips or Segments panel. The simple editor has one; advanced mode has the times
 * in full (when the title is a name), then length, frames and size, then what's changed on the segment.
 */
export default function getSegmentCardDetails({ seg, simpleMode, timeStr, duration, frameCount, sizeStr, formatTimecode, t }: {
  seg: SegmentBase,
  simpleMode: boolean,
  timeStr: string,
  /** As exported (at its speed). None for a marker. */
  duration: number | undefined,
  frameCount: number | undefined,
  sizeStr: string | undefined,
  formatTimecode: FormatTimecode,
  t: TFunction,
}): string[] {
  const speed = `${Math.round(getSegmentSpeed(seg) * 100)}%`;
  const hasSpeed = getSegmentSpeed(seg) !== 1;
  // Crop applies to one clip only, so say which ones have it (as speed does).
  const cropped = hasSegmentCrop(seg) ? [t('Cropped')] : [];

  if (simpleMode) {
    return [[
      ...(seg.name ? [timeStr] : []),
      ...(duration != null ? [formatClipLength(duration)] : []),
      ...(hasSpeed ? [speed] : []),
      ...cropped,
    ].join(separator)].filter((line) => line !== '');
  }

  let volume: string[] = [];
  if (seg.audioMuted) volume = [t('Muted')];
  else if (isClipVolumeChanged(seg)) volume = [t('Volume {{percent}}%', { percent: dbToPercent(seg.audioGainDb ?? 0) })];

  return [
    seg.name ? timeStr : '',
    duration != null ? [
      formatTimecode({ seconds: duration, shorten: true }),
      t('{{frames}} frames', { frames: frameCount ?? '?' }),
      ...(sizeStr != null ? [`~${sizeStr}`] : []),
    ].join(separator) : '',
    [...(hasSpeed ? [t('Speed {{percent}}', { percent: speed })] : []), ...cropped, ...volume].join(separator),
  ].filter((line) => line !== '');
}
