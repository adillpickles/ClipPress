import type { FFprobeStream } from '../../common/ffprobe';

// "Add it after" (Beta 8): a dropped video goes after the open recording by joining the two files as they are (no
// re-encoding), and the joined recording opens with the edits made so far and the added video as one more clip. That
// only works for videos recorded alike, which a recorder's clips are.

/** What two tracks must share to be joined as they are (the same list the Join files dialog warns about). */
const sameKeys = ['codec_type', 'codec_name', 'width', 'height', 'pix_fmt', 'profile', 'level', 'sample_fmt', 'sample_rate', 'channels', 'r_frame_rate', 'time_base'] as const;

/** Cover art and other still pictures aren't tracks to join. */
const isRealTrack = (stream: FFprobeStream) => stream.codec_type === 'audio' || (stream.codec_type === 'video' && stream.disposition?.attached_pic !== 1);

/**
 * Whether a video can go after a recording without re-encoding either: the same picture and sound tracks, in the same
 * order, made the same way.
 */
export function canAddVideoAfter(recordingStreams: readonly FFprobeStream[], addedStreams: readonly FFprobeStream[]) {
  const recording = recordingStreams.filter((stream) => isRealTrack(stream));
  const added = addedStreams.filter((stream) => isRealTrack(stream));
  if (recording.length === 0 || recording.length !== added.length) return false;
  if (!recording.some((stream) => stream.codec_type === 'video')) return false;
  return recording.every((stream, index) => sameKeys.every((key) => stream[key] === added[index]![key]));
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
