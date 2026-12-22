import type { TFunction } from 'i18next';

import type { FileOpenExtra } from './components/FileOpenChoice';

/** What's being opened: a video or sound, a ClipPress project (.llc), or subtitles (.srt). */
export type OpenedFileKind = 'media' | 'project' | 'subtitles';

export interface FileOpenSituation {
  simpleMode: boolean,
  isFileOpened: boolean,
  invertCutSegments: boolean,
  hasBatch: boolean,
}

/**
 * What the open-file question offers for one file, besides opening it. Both editors offer to add a video after this
 * recording and a sound under it; advanced mode also has everything LosslessCut's own question had: the likely one for a
 * project or subtitles beside them, the rest under "More options".
 */
export function getFileOpenExtras({ kind, hasPicture, hasSound, simpleMode, isFileOpened, invertCutSegments, hasBatch }: FileOpenSituation & {
  kind: OpenedFileKind,
  /** What the file has, once an open recording can take it: a sound file offers its sound, a silent video its picture. */
  hasPicture: boolean,
  hasSound: boolean,
}, t: TFunction): FileOpenExtra[] {
  const isMedia = kind === 'media';
  // Added sounds aren't in an export that cuts the clips away, so advanced mode doesn't offer one then.
  const takesSounds = simpleMode || !invertCutSegments;
  const adds: FileOpenExtra[] = isFileOpened && isMedia ? [
    // A video goes after this recording, as one more clip; a sound (a video's too) under it, on its own lane.
    ...(hasPicture ? [{ key: 'addAfter', label: t('Add it after'), add: 'after' as const }] : []),
    ...(hasSound && takesSounds ? [{ key: 'tracksAudio', label: t('Add its sound'), add: 'audio' as const }] : []),
  ] : [];
  // The simple editor joins from its menu (Join files…); a project's or subtitles' own choices, and the batch list, are
  // advanced mode's.
  if (simpleMode) return adds;

  if (!isFileOpened) return hasBatch ? [{ key: 'addToBatch', label: t('Add it to the batch list'), add: 'batch' }] : [];
  return [
    ...adds,
    ...(kind === 'project' ? [{ key: 'project', label: t('Load its segments'), add: 'segments' as const }] : []),
    ...(kind === 'subtitles' ? [{ key: 'subtitles', label: t('Turn it into segments'), add: 'segments' as const }] : []),
    // A project has no tracks to add or join.
    ...(kind !== 'project' ? [{ key: 'tracks', label: t('Include all tracks from the new file') }] : []),
    ...(isMedia ? [{ key: 'mergeWithCurrentFile', label: t('Merge/concatenate with current file') }] : []),
    ...(hasBatch ? [{ key: 'addToBatch', label: t('Add the file to the batch list') }] : []),
  ];
}

/** The same for several files onto an open recording. */
export function getFilesOpenExtras({ simpleMode }: { simpleMode: boolean }, t: TFunction): FileOpenExtra[] {
  if (simpleMode) return [{ key: 'mergeWithCurrentFile', label: t('Join them after this recording') }];
  return [
    { key: 'addToBatch', label: t('Add them to the batch list'), add: 'batch' },
    { key: 'mergeWithCurrentFile', label: t('Join them after this recording'), add: 'after' },
  ];
}
