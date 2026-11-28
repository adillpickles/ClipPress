import type { FFprobeStream } from '../../common/ffprobe';

// "Add it after" (Beta 8): a dropped video goes after the open recording by joining the two files as they are (no
// re-encoding), and the joined recording opens with the edits made so far and the added video as one more clip. That
// only works for videos recorded alike, which a recorder's clips are.

/** What two tracks must share to be joined as they are (the same list the Join files dialog warns about). */
const sameKeys = ['codec_type', 'codec_name', 'width', 'height', 'pix_fmt', 'profile', 'level', 'sample_fmt', 'sample_rate', 'channels', 'r_frame_rate', 'time_base'] as const;

const isPicture = (stream: FFprobeStream) => stream.codec_type === 'video' && stream.disposition?.attached_pic !== 1;

/**
 * Whether a video can go after a recording without re-encoding either: the same tracks, in the same order, made the
 * same way. Every track counts (cover art and data too): the join takes them all, one after the other by their place.
 */
export function canAddVideoAfter(recordingStreams: readonly FFprobeStream[], addedStreams: readonly FFprobeStream[]) {
  if (recordingStreams.length !== addedStreams.length) return false;
  if (!recordingStreams.some((stream) => isPicture(stream))) return false;
  return recordingStreams.every((stream, index) => sameKeys.every((key) => stream[key] === addedStreams[index]![key])
    && stream.disposition?.attached_pic === addedStreams[index]!.disposition?.attached_pic);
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
