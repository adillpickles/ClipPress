import type { FFprobeStream } from '../../common/ffprobe';
import { isSpareSound, shouldCopyStreamByDefault } from './util/streams';

// "Add it after" (Beta 8): a dropped video goes after the open recording by joining the two files as they are (no
// re-encoding), and the joined recording opens with the edits made so far and the added video as one more clip. That
// only works for videos recorded alike, which a recorder's clips are.

/** What two tracks must share to be joined as they are (the same list the Join files dialog warns about). */
const sameKeys = ['codec_type', 'codec_name', 'width', 'height', 'pix_fmt', 'profile', 'level', 'sample_fmt', 'sample_rate', 'channels', 'r_frame_rate', 'time_base'] as const;

const isPicture = (stream: FFprobeStream) => stream.codec_type === 'video' && stream.disposition?.attached_pic !== 1;

const areAlike = (recordingStreams: readonly FFprobeStream[], addedStreams: readonly FFprobeStream[]) => (
  recordingStreams.length === addedStreams.length
  && recordingStreams.some((stream) => isPicture(stream))
  && recordingStreams.every((stream, index) => stream.index === addedStreams[index]!.index
    && sameKeys.every((key) => stream[key] === addedStreams[index]![key])
    && stream.disposition?.attached_pic === addedStreams[index]!.disposition?.attached_pic)
);

/**
 * The recording's tracks a video can go after without re-encoding either, or undefined when it can't: the same tracks,
 * in the same order, made the same way. Every track counts (cover art and data too): the join takes them all, one after
 * the other by their place. Only an iPhone video next to one without its spatial audio is joined on what both have: that
 * sound, and the data written with it, aren't in an export either.
 */
export function getJoinedStreams<T extends FFprobeStream>(recordingStreams: readonly T[], addedStreams: readonly FFprobeStream[]) {
  if (areAlike(recordingStreams, addedStreams)) return [...recordingStreams];
  const hasSpareSound = [recordingStreams, addedStreams].some((streams) => streams.some((stream) => isSpareSound(stream, streams)));
  if (!hasSpareSound) return undefined;
  const getExported = <U extends FFprobeStream>(streams: readonly U[]) => streams.filter((stream) => shouldCopyStreamByDefault(stream) && !isSpareSound(stream, streams));
  const recordingExported = getExported(recordingStreams);
  return areAlike(recordingExported, getExported(addedStreams)) ? recordingExported : undefined;
}

/** The longest a joined recording's name gets (without its extension): Windows paths have a limit, and it shows in the title bar. */
const maxJoinedNameLength = 100;

/**
 * The joined recording's name: both names, so it's clear what it is; when that's too long, the recording's name and
 * that something was added.
 */
export function getJoinedName(recordingName: string, addedName: string) {
  const both = `${recordingName} + ${addedName}`;
  if (both.length <= maxJoinedNameLength) return both;
  return `${recordingName.slice(0, maxJoinedNameLength - 4)} + 1`;
}
