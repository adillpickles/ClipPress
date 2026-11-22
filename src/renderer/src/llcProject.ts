import isEqual from 'lodash/isEqual';

import { isDurationValid, mapSaveableSegments } from './segments';
import type { AddedSound, CustomTagsByFile, LlcProject, OverlayClip, ParamsByStreamId, QuietStretch, StateSegment, StreamParams } from './types';
import type { CropShape } from './segmentCrop';

/** Stream params as stored: unset values (e.g. gain reset to 0 dB) are left out. */
function getSetStreamParams(params: StreamParams) {
  return Object.fromEntries(Object.entries(params).filter(([, value]) => value !== undefined)) as StreamParams;
}

function serializeProjectStreamEdits({ mediaFilePath, customTagsByFile, paramsByStreamId }: {
  mediaFilePath: string,
  customTagsByFile?: CustomTagsByFile | undefined,
  paramsByStreamId?: ParamsByStreamId | undefined,
}): LlcProject['streamEdits'] {
  const customTags = customTagsByFile?.[mediaFilePath];
  const hasCustomTags = customTags != null && Object.keys(customTags).length > 0;
  const fileStreamParams = paramsByStreamId?.get(mediaFilePath);
  const streamParams = fileStreamParams != null
    ? [...fileStreamParams.entries()]
      .map(([streamId, params]) => ({ streamId, params: getSetStreamParams(params) }))
      .filter(({ params }) => Object.keys(params).length > 0)
      .sort(({ streamId: streamIdA }, { streamId: streamIdB }) => streamIdA - streamIdB)
    : [];

  if (!hasCustomTags && streamParams.length === 0) return undefined;

  return {
    ...(hasCustomTags ? { customTags } : {}),
    ...(streamParams.length > 0 ? { streamParams } : {}),
  };
}

/** The sounds of an edit (Beta 7): added under the video, and the quiet stretches of the recording's own. */
export interface ProjectSounds {
  added: AddedSound[],
  recordingQuiet: QuietStretch[],
}

export const noProjectSounds: ProjectSounds = { added: [], recordingQuiet: [] };

export const getProjectSounds = (project: Pick<LlcProject, 'addedSounds' | 'recordingQuiet'>): ProjectSounds => (
  project.addedSounds == null && project.recordingQuiet == null ? noProjectSounds : { added: project.addedSounds ?? [], recordingQuiet: project.recordingQuiet ?? [] }
);

/**
 * A project's contents. No segments means the whole file, untouched: see `encodeLlcProjectFile`
 * for how that is stored.
 */
export function buildLlcProjectData({ mediaFileName, mediaFilePath, cutSegments, customTagsByFile, paramsByStreamId, overlayClips, cropShape, sounds }: {
  mediaFileName: string,
  mediaFilePath: string,
  cutSegments: StateSegment[],
  customTagsByFile?: CustomTagsByFile | undefined,
  paramsByStreamId?: ParamsByStreamId | undefined,
  overlayClips?: OverlayClip[] | undefined,
  /** The export's shape; the recording's own isn't written. */
  cropShape?: CropShape | undefined,
  /** Added sounds and quiet stretches (Beta 7). */
  sounds?: ProjectSounds | undefined,
}): LlcProject {
  return {
    version: 3,
    mediaFileName,
    mediaFilePath,
    cutSegments: mapSaveableSegments(cutSegments),
    streamEdits: serializeProjectStreamEdits({ mediaFilePath, customTagsByFile, paramsByStreamId }),
    ...(overlayClips != null && overlayClips.length > 0 ? { overlayClips } : {}),
    ...(cropShape != null && cropShape !== 'original' ? { cropShape } : {}),
    ...(sounds != null && sounds.added.length > 0 ? { addedSounds: sounds.added } : {}),
    ...(sounds != null && sounds.recordingQuiet.length > 0 ? { recordingQuiet: sounds.recordingQuiet } : {}),
  };
}

/** The full-file segment a file opens with, before the user changes or deselects it. */
export function isUntouchedInitialSegment(segments: readonly StateSegment[]) {
  return segments.length === 1 && segments[0]!.initial === true && segments[0]!.selected;
}

/**
 * The segments a project's contents hold. The untouched full-file segment is left out, the same
 * as no segments at all: both mean the whole file, and opening the media recreates the segment.
 */
export function getProjectSegmentsToSave(segments: StateSegment[]) {
  return isUntouchedInitialSegment(segments) ? [] : segments;
}

/**
 * A project as written to its file.
 *
 * Every version 3 reader, including released ClipPress versions, rejects a project without
 * segments before reading the rest of it (text, gain). So the whole file is stored as one
 * full-length segment, which those readers load as an ordinary segment. The `initial` flag, which
 * they ignore, tells newer readers that it is the untouched whole file rather than a segment the
 * user made (see `getProjectSegmentsToLoad`). The format stays version 3: older readers still read
 * everything in it.
 */
export function encodeLlcProjectFile(project: LlcProject, fileDuration: number | undefined): LlcProject {
  if (project.cutSegments.length > 0) return project;
  return {
    ...project,
    cutSegments: [{ start: 0, ...(isDurationValid(fileDuration) ? { end: fileDuration } : {}), name: '', selected: true, initial: true }],
  };
}

/**
 * The file also notes the recording's length (`mediaDuration`), so that edits opened with a recording found somewhere
 * else can be checked against it. Not part of the project's contents: a change of it alone is not saved, except to a
 * file this open of the recording already wrote, so an early save gets it too (see ProjectAutoSave).
 */
export function withMediaDuration(file: LlcProject, fileDuration: number | undefined): LlcProject {
  return isDurationValid(fileDuration) ? { ...file, mediaDuration: fileDuration } : file;
}

/** The segments to load from a project file. None for the whole file: opening the media creates its segment. */
export function getProjectSegmentsToLoad(project: LlcProject) {
  const [first, ...rest] = project.cutSegments;
  const isWholeFile = first == null || (rest.length === 0 && first.initial === true && first.selected !== false);
  return isWholeFile ? [] : project.cutSegments;
}

/**
 * What a project file holds as it loads: its segments with the defaults a load gives them, its text and its stream
 * edits. Not what only describes the file (the recording's name, path and length) nor how it was written.
 */
function getLoadedEdits(project: LlcProject) {
  const cutSegments = getProjectSegmentsToLoad(project).map(({ start, end, name, tags, selected, speed, crop, audioGainDb, audioMuted }) => ({
    start, end, name: name ?? '', tags, selected: selected ?? true, speed, crop, audioGainDb, audioMuted: audioMuted === true ? true : undefined,
  }));
  return { cutSegments, streamEdits: project.streamEdits, overlayClips: project.overlayClips ?? [], cropShape: project.cropShape ?? 'original', sounds: getProjectSounds(project) };
}

/** Whether two project files hold the same edits: they load the same, however each was written. */
export function isSameProjectEdits(a: LlcProject, b: LlcProject) {
  return isEqual(getLoadedEdits(a), getLoadedEdits(b));
}

/** Whether a project holds anything that opening its media file would not produce by itself. */
export function hasProjectEdits(project: LlcProject) {
  return project.cutSegments.length > 0 || project.streamEdits != null || (project.overlayClips?.length ?? 0) > 0 || (project.cropShape ?? 'original') !== 'original'
    || (project.addedSounds?.length ?? 0) > 0 || (project.recordingQuiet?.length ?? 0) > 0;
}
