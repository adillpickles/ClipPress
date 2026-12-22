import type { CSSProperties, ReactNode } from 'react';
import i18n from 'i18next';
import { Trans } from 'react-i18next';
import invariant from 'tiny-invariant';
import { FaArrowRight, FaExclamationTriangle, FaInfoCircle, FaQuestionCircle } from 'react-icons/fa';
import pMap from 'p-map';

import { formatDuration } from '../util/duration';
import { parseRatio } from '../../../common/util';
import { parseYouTube } from '../edlFormats';
import { isMasBuild, isWindows, trashFile, unlinkWithRetry } from '../util';
import type { ParseTimecode } from '../types';
import type { FindKeyframeMode } from '../ffmpeg';
import { dangerColor, primaryColor, warningColor } from '../colors';
import getSwal from '../swal';
import FileOpenChoice from '../components/FileOpenChoice';
import type { FileOpenExtra } from '../components/FileOpenChoice';
import mainApi from '../mainApi';
import type { ProjectSaveFailure } from '../projectAutoSave';
import type { UserCloseChoice } from '../saveBeforeClose';
import lazyRemote from '../lazyRemote';

const { lstat } = window.require('fs/promises');
const { basename, dirname } = window.require('path');
const { existsSync } = window.require('fs');
const remote = window.require('@electron/remote');
const dialog = lazyRemote(() => remote.dialog);


// Since Electron 43 an Open dialog given no folder starts in Downloads, and Windows no longer remembers the last one:
// remember it here (this window's storage), and the very first time start in Videos, where recorders save.
const lastDialogDirKey = 'lastDialogDir';
function getDialogStartDir(): string | undefined {
  try {
    const remembered = localStorage.getItem(lastDialogDirKey);
    if (remembered != null && existsSync(remembered)) return remembered;
    return remote.app.getPath('videos');
  } catch {
    return undefined;
  }
}

// https://github.com/mifi/lossless-cut/issues/1495
export const showOpenDialog = async ({
  filters = isWindows ? [{ name: i18n.t('All Files'), extensions: ['*'] }] : undefined,
  title,
  defaultPath,
  ...props
}: Omit<Parameters<typeof dialog.showOpenDialog>[0], 'title'> & { title: string }) => {
  const startDir = defaultPath ?? getDialogStartDir();
  // Owned by the app's window, so it opens over ClipPress (on its monitor), not where Windows last put a picker.
  const result = await dialog.showOpenDialog(remote.getCurrentWindow(), { ...props, title, ...(startDir != null ? { defaultPath: startDir } : {}), ...(filters != null ? { filters } : {}) });
  const [picked] = result.filePaths;
  if (!result.canceled && picked != null) {
    try {
      localStorage.setItem(lastDialogDirKey, props.properties?.includes('openDirectory') ? picked : dirname(picked));
    } catch (err) {
      console.warn('Could not remember the folder', err);
    }
  }
  return result;
};

export async function askForYouTubeInput({ fileDuration }: { fileDuration?: number | undefined }) {
  const example = i18n.t('YouTube video description\n00:00 Intro\n00:01 Chapter 2\n00:00:02.123 Chapter 3');
  const { value } = await getSwal().Swal.fire({
    title: i18n.t('Import text chapters / YouTube'),
    input: 'textarea',
    inputPlaceholder: example,
    text: i18n.t('Paste or type a YouTube chapters description or textual chapter description'),
    showCancelButton: true,
    inputValidator: (v) => {
      if (v) {
        const edl = parseYouTube(v);
        if (edl.length > 0) return null;
      }
      return i18n.t('Please input a valid format.');
    },
  });

  if (value == null) return [];

  const parsed = parseYouTube(value);

  // last segment shouldn't be a marker https://github.com/mifi/lossless-cut/discussions/2552
  return parsed.map((segment, i) => (
    i === parsed.length - 1 ? { ...segment, end: fileDuration } : segment
  ));
}

export async function askForInputDir(defaultPath?: string | undefined) {
  const { filePaths } = await showOpenDialog({
    properties: ['openDirectory', 'createDirectory'],
    defaultPath: defaultPath!,
    title: i18n.t('Please confirm folder'),
    message: i18n.t('Press confirm to grant ClipPress access to write the project file (due to App Sandbox restrictions).'),
    buttonLabel: i18n.t('Confirm'),
  });
  return (filePaths && filePaths.length === 1) ? filePaths[0] : undefined;
}

export async function askForOutDir(defaultPath?: string | undefined) {
  const { filePaths } = await showOpenDialog({
    properties: ['openDirectory', 'createDirectory'],
    defaultPath: defaultPath!,
    title: i18n.t('Where do you want to save output files?'),
    message: i18n.t('Where do you want to save output files? Make sure there is enough free space in this folder'),
    buttonLabel: i18n.t('Select output folder'),
  });
  const [filePath] = filePaths;
  if (!filePath || filePaths.length !== 1) {
    return undefined;
  }
  // sanity check for directory. Don't trust showOpenDialog 100%, see https://github.com/mifi/lossless-cut/issues/2719
  if (!(await lstat(filePath)).isDirectory()) {
    console.warn('Selected output path is not a directory', filePath);
    return undefined;
  }
  return filePath;
}

export async function askForFfPath(defaultPath?: string | undefined) {
  const { filePaths } = await showOpenDialog({
    properties: ['openDirectory'],
    defaultPath: defaultPath!,
    title: i18n.t('Select custom FFmpeg directory'),
  });
  return (filePaths && filePaths.length === 1) ? filePaths[0] : undefined;
}

export async function askForFileOpenAction(inputOptions: Record<string, string>) {
  let value: string | undefined;

  function onClick(key?: string) {
    value = key;
    getSwal().Swal.close();
  }

  const swal = getSwal().ReactSwal.fire({
    title: i18n.t('Open new file'),
    html: (
      <div className="clippress-choice-modal">
        <div className="clippress-choice-modal-copy">
          {i18n.t('You opened a new file. What do you want to do?')}
        </div>

        {Object.entries(inputOptions).map(([key, text]) => (
          <button
            type="button"
            key={key}
            onClick={() => onClick(key)}
            className="button-unstyled clippress-choice-action"
          >
            <span className="clippress-choice-action-icon">
              <FaArrowRight />
            </span>
            <span className="clippress-choice-action-label">{text}</span>
          </button>
        ))}

        <button
          type="button"
          onClick={() => onClick()}
          className="button-unstyled clippress-choice-action clippress-choice-action-cancel"
        >
          <span className="clippress-choice-action-icon" style={{ color: dangerColor }}>
            <FaArrowRight />
          </span>
          <span className="clippress-choice-action-label">{i18n.t('Cancel')}</span>
        </button>
      </div>
    ),
    showCancelButton: false,
    showConfirmButton: false,
    showCloseButton: true,
    customClass: {
      popup: 'clippress-choice-popup',
      closeButton: 'clippress-choice-close',
    },
  });

  await swal;

  return value;
}

/**
 * The simple editor's version: open the dropped file, add it to this recording, or cancel. A small question: its
 * title is the file's name, it has a quiet Cancel and no close button; Escape and a click outside close it too.
 */
export async function askForFileOpenChoice({ fileName, openLabel, extras }: {
  fileName: string,
  openLabel?: string,
  extras: FileOpenExtra[],
}) {
  let value: string | undefined;
  const swal = getSwal().ReactSwal.fire({
    html: (
      <FileOpenChoice
        fileName={fileName}
        openLabel={openLabel}
        extras={extras}
        onChoose={(key) => {
          value = key;
          getSwal().Swal.close();
        }}
      />
    ),
    showCancelButton: false,
    showConfirmButton: false,
    showCloseButton: false,
    customClass: {
      popup: 'clippress-choice-popup clippress-open-choice',
    },
    // Its title is inside the content.
    didOpen: (popup) => popup.setAttribute('aria-labelledby', 'clippress-open-choice-title'),
  });
  await swal;
  return value;
}

export async function showDiskFull() {
  await getSwal().Swal.fire({
    icon: 'error',
    text: i18n.t('The output location has no storage space remaining. Please free up some space and try again.'),
  });
}

export async function showMuxNotSupported() {
  await getSwal().Swal.fire({
    icon: 'error',
    text: i18n.t('At least one codec is not supported by the selected output file format. Try another output format or try to disable one or more tracks.'),
  });
}

export async function showOutputNotWritable() {
  await getSwal().Swal.fire({
    icon: 'error',
    text: i18n.t('You are not allowed to write the output file. This probably means that the file already exists with the wrong permissions, or you don\'t have write permissions to the output folder.'),
  });
}

export async function showRefuseToOverwrite() {
  await getSwal().Swal.fire({
    icon: 'warning',
    text: i18n.t('Output file already exists, refusing to overwrite. You can turn on overwriting in settings.'),
  });
}

export async function askForImportChapters({ simpleMode = false }: { simpleMode?: boolean } = {}) {
  const { isConfirmed } = await getSwal().Swal.fire({
    icon: 'question',
    text: simpleMode ? i18n.t('This recording has chapter marks. Make a clip for each?') : i18n.t('This file has embedded chapters. Do you want to import the chapters as cut-segments?'),
    showCancelButton: true,
    cancelButtonText: simpleMode ? i18n.t('No thanks') : i18n.t('Ignore chapters'),
    confirmButtonText: simpleMode ? i18n.t('Make clips') : i18n.t('Import chapters'),
  });

  return isConfirmed;
}

const maxSegments = 1000;

async function askForNumSegments() {
  const { value } = await getSwal().Swal.fire({
    input: 'number',
    inputAttributes: {
      min: String(0),
      max: String(maxSegments),
    },
    showCancelButton: true,
    inputValue: '2',
    text: i18n.t('Divide timeline into a number of equal length segments'),
    inputValidator: (v) => {
      const parsed = parseInt(v, 10);
      if (!Number.isNaN(parsed) && parsed >= 2 && parsed <= maxSegments) return null;
      return i18n.t('Please input a valid number of segments');
    },
  });

  if (value == null) return undefined;

  return parseInt(value, 10);
}

export async function createNumSegments(totalDuration: number) {
  const numSegments = await askForNumSegments();
  if (numSegments == null) return undefined;
  const edl: { start: number, end: number }[] = [];
  const segDuration = totalDuration / numSegments;
  for (let i = 0; i < numSegments; i += 1) {
    edl.push({ start: i * segDuration, end: i === numSegments - 1 ? totalDuration : (i + 1) * segDuration });
  }
  return edl;
}

export async function askForSegmentDuration({ totalDuration, inputPlaceholder, parseTimecode }: {
  totalDuration: number,
  inputPlaceholder: string,
  parseTimecode: ParseTimecode,
}) {
  const { value } = await getSwal().Swal.fire({
    input: 'text',
    showCancelButton: true,
    inputValue: inputPlaceholder,
    text: i18n.t('Divide timeline into a number of segments with the specified length'),
    inputValidator: (v) => {
      const segmentDuration = parseTimecode(v);
      if (segmentDuration != null) {
        const numSegments = Math.ceil(totalDuration / segmentDuration);
        if (segmentDuration > 0 && segmentDuration < totalDuration && numSegments <= maxSegments) return null;
      }
      return i18n.t('Please input a valid duration. Example: {{example}}', { example: inputPlaceholder });
    },
  });

  if (value == null) return undefined;

  return parseTimecode(value);
}

// https://github.com/mifi/lossless-cut/issues/1153
async function askForSegmentsRandomDurationRange() {
  function parse(str: string) {
    // eslint-disable-next-line unicorn/better-regex
    const match = str.replaceAll(/\s/g, '').match(/^duration([\d.]+)to([\d.]+),gap([-\d.]+)to([-\d.]+)$/i);
    if (!match) return undefined;
    const values = match.slice(1);
    const parsed = values.map((val) => parseFloat(val));

    const durationMin = parsed[0]!;
    const durationMax = parsed[1]!;
    const gapMin = parsed[2]!;
    const gapMax = parsed[3]!;

    if (!(parsed.every((val) => !Number.isNaN(val)) && durationMin <= durationMax && gapMin <= gapMax && durationMin > 0)) return undefined;
    return { durationMin, durationMax, gapMin, gapMax };
  }

  const { value } = await getSwal().Swal.fire({
    input: 'text',
    showCancelButton: true,
    inputValue: 'Duration 3 to 5, Gap 0 to 2',
    text: i18n.t('Divide timeline into segments with randomized durations and gaps between segments, in a range specified in seconds with the correct format.'),
    inputValidator: (v) => {
      const parsed = parse(v);
      if (!parsed) return i18n.t('Invalid input');
      return null;
    },
  });

  if (value == null) return undefined;

  return parse(value);
}

async function askForSegmentsStartOrEnd(text: string) {
  const { value } = await getSwal().Swal.fire<string>({
    input: 'radio',
    showCancelButton: true,
    inputOptions: {
      start: i18n.t('Start'),
      end: i18n.t('End'),
      both: i18n.t('Both'),
    },
    inputValue: 'both',
    text,
  });
  if (!value) return undefined;

  return value === 'both' ? ['start', 'end'] as const : [value as 'start' | 'end'] as const;
}

export async function askForShiftSegments({ inputPlaceholder, parseTimecode }: {
  inputPlaceholder: string,
  parseTimecode: ParseTimecode,
}) {
  function parseValue(value: string) {
    let parseableValue = value;
    let sign = 1;
    if (parseableValue[0] === '-') {
      parseableValue = parseableValue.slice(1);
      sign = -1;
    }
    const duration = parseTimecode(parseableValue);
    if (duration != null && duration > 0) {
      return duration * sign;
    }
    return undefined;
  }

  const { value } = await getSwal().Swal.fire<string>({
    input: 'text',
    showCancelButton: true,
    inputValue: inputPlaceholder,
    text: i18n.t('Shift all segments on the timeline by this amount. Negative values will be shifted back, while positive value will be shifted forward in time.'),
    inputValidator: (v) => {
      const parsed = parseValue(v);
      if (parsed == null) return i18n.t('Please input a valid duration. Example: {{example}}', { example: inputPlaceholder });
      return null;
    },
  });

  if (value == null) return undefined;
  const parsed = parseValue(value);
  invariant(parsed != null);

  const startOrEnd = await askForSegmentsStartOrEnd(i18n.t('Do you want to shift the start or end timestamp by {{time}}?', { time: formatDuration({ seconds: parsed, shorten: true }) }));
  if (startOrEnd == null) return undefined;

  return {
    shiftAmount: parsed,
    shiftKeys: startOrEnd,
  };
}


export async function askForAlignSegments() {
  const startOrEnd = await askForSegmentsStartOrEnd(i18n.t('Do you want to align the segment start or end timestamps to keyframes?'));
  if (startOrEnd == null) return undefined;

  const { value: mode } = await getSwal().Swal.fire<FindKeyframeMode | 'opposing'>({
    input: 'radio',
    showCancelButton: true,
    inputOptions: {
      nearest: i18n.t('Nearest keyframe'),
      before: i18n.t('Previous keyframe'),
      after: i18n.t('Next keyframe'),
      opposing: i18n.t('Segment start to previous keyframe and end to next keyframe'),
    } satisfies Record<FindKeyframeMode | 'opposing', unknown>,
    inputValue: 'before',
    text: i18n.t('Do you want to align segment times to the nearest, previous or next keyframe?'),
  });

  if (mode == null) return undefined;

  return {
    mode,
    startOrEnd,
  };
}

export interface CleanupChoicesType {
  trashTmpFiles: boolean,
  closeFile: boolean,
  askForCleanup: boolean,
  cleanupAfterExport?: boolean | undefined,
  trashSourceFile?: boolean,
  trashProjectFile?: boolean,
  deleteIfTrashFails?: boolean,
}
export type CleanupChoice = keyof CleanupChoicesType;

function parseBytesHuman(str: string) {
  const match = str.replaceAll(/\s/g, '').match(/^(\d+)([gkmt]?)b$/i);
  if (!match) return undefined;
  const size = parseInt(match[1]!, 10);
  const unit = match[2]!.toLowerCase();
  if (unit === 't') return size * 1024 * 1024 * 1024 * 1024;
  if (unit === 'g') return size * 1024 * 1024 * 1024;
  if (unit === 'm') return size * 1024 * 1024;
  if (unit === 'k') return size * 1024;
  return size;
}

export async function createFixedByteSixedSegments({ fileDuration, fileSize }: {
  fileDuration: number, fileSize: number,
}) {
  const example = '100 MB';
  const { value } = await getSwal().Swal.fire({
    input: 'text',
    showCancelButton: true,
    inputValue: example,
    inputPlaceholder: example,
    text: i18n.t('Divide timeline into a number of segments with an approximate byte size'),
    inputValidator: (v) => {
      const bytes = parseBytesHuman(v);
      if (bytes != null) return undefined;
      return i18n.t('Please input a valid size. Example: {{example}}', { example });
    },
  });

  if (value == null) return undefined;

  const parsed = parseBytesHuman(value);
  invariant(parsed != null);

  return fileDuration * (parsed / fileSize);
}


export async function createRandomSegments(totalDuration: number) {
  const response = await askForSegmentsRandomDurationRange();
  if (response == null) return undefined;

  const { durationMin, durationMax, gapMin, gapMax } = response;

  const randomInRange = (min: number, max: number) => min + Math.random() * (max - min);

  const edl: { start: number, end: number }[] = [];
  for (let start = randomInRange(gapMin, gapMax); start < totalDuration && edl.length < maxSegments; start += randomInRange(gapMin, gapMax)) {
    const end = Math.min(totalDuration, start + randomInRange(durationMin, durationMax));
    edl.push({ start, end });
    start = end;
  }
  return edl;
}

const MovSuggestion = ({ fileFormat }: { fileFormat: string | undefined }) => (fileFormat === 'mp4' ? <li><Trans>Change output <b>Format</b> from <b>MP4</b> to <b>MOV</b></Trans></li> : null);
const OutputFormatSuggestion = () => <li><Trans>Select a different output <b>Format</b> (<b>matroska</b> and <b>mp4</b> support most codecs)</Trans></li>;
const WorkingDirectorySuggestion = () => <li><Trans>Set a different <b>Working directory</b></Trans></li>;
const DifferentFileSuggestion = () => <li><Trans>Try with a <b>Different file</b></Trans></li>;
const HelpSuggestion = () => <li><Trans>See <b>Help</b></Trans> menu</li>;
const ErrorReportSuggestion = () => <li><Trans>If nothing helps, you can send an <b>Error report</b></Trans></li>;

/** The simple editor's: one plain line (the checklist names controls it doesn't have). */
async function showSimpleExportFailedDialog({ title }: { title: string }) {
  const { value } = await getSwal().ReactSwal.fire({ title, html: <div>{i18n.t('Something went wrong while exporting. Try again, or send a report so it can be fixed.')}</div>, showConfirmButton: true, showCancelButton: true, cancelButtonText: i18n.t('OK'), confirmButtonText: i18n.t('Report'), reverseButtons: true, focusCancel: true });
  return value;
}

// todo Dialog component
export async function showExportFailedDialog({ fileFormat, safeOutputFileName, simpleMode = false }: { fileFormat: string | undefined, safeOutputFileName: boolean, simpleMode?: boolean }) {
  if (simpleMode) return showSimpleExportFailedDialog({ title: i18n.t('Could not export this clip') });
  const html = (
    <div style={{ textAlign: 'left' }}>
      <Trans>Try one of the following before exporting again:</Trans>
      <ol>
        {!safeOutputFileName && <li><Trans>Output file names are not sanitized. Try to enable sanitazion or check your segment labels for invalid characters.</Trans></li>}
        <MovSuggestion fileFormat={fileFormat} />
        <OutputFormatSuggestion />
        <li><Trans>Disable unnecessary <b>Tracks</b></Trans></li>
        <li><Trans>Try both <b>Normal cut</b> and <b>Keyframe cut</b></Trans></li>
        <WorkingDirectorySuggestion />
        <DifferentFileSuggestion />
        <HelpSuggestion />
        <ErrorReportSuggestion />
      </ol>
    </div>
  );

  const { value } = await getSwal().ReactSwal.fire({ title: i18n.t('Unable to export this file'), html, showConfirmButton: true, showCancelButton: true, cancelButtonText: i18n.t('OK'), confirmButtonText: i18n.t('Report'), reverseButtons: true, focusCancel: true });
  return value;
}

// todo Dialog component
export async function showConcatFailedDialog({ fileFormat, simpleMode = false }: { fileFormat: string | undefined, simpleMode?: boolean }) {
  if (simpleMode) return showSimpleExportFailedDialog({ title: i18n.t('Could not join these clips') });
  const html = (
    <div style={{ textAlign: 'left' }}>
      <Trans>Try each of the following before merging again:</Trans>
      <ol>
        <MovSuggestion fileFormat={fileFormat} />
        <OutputFormatSuggestion />
        <li><Trans>Disable <b>merge options</b></Trans></li>
        <WorkingDirectorySuggestion />
        <DifferentFileSuggestion />
        <HelpSuggestion />
        <ErrorReportSuggestion />
      </ol>
    </div>
  );

  const { value } = await getSwal().ReactSwal.fire({ title: i18n.t('Unable to merge files'), html, showConfirmButton: true, showCancelButton: true, cancelButtonText: i18n.t('OK'), confirmButtonText: i18n.t('Report'), reverseButtons: true, focusCancel: true });
  return value;
}

export async function openYouTubeChaptersDialog(text: string) {
  const { isConfirmed } = await getSwal().ReactSwal.fire({
    showCloseButton: true,
    showCancelButton: true,
    title: i18n.t('YouTube Chapters'),
    confirmButtonText: i18n.t('Copy to clipboard'),
    cancelButtonText: i18n.t('Close'),
    html: (
      <div style={{ textAlign: 'left', overflow: 'auto', maxHeight: 300, overflowY: 'auto' }}>

        <p>{i18n.t('Copy to YouTube description/comment:')}</p>

        <div style={{ fontWeight: 600, fontSize: 12, whiteSpace: 'pre-wrap' }} contentEditable suppressContentEditableWarning>
          {text}
        </div>
      </div>
    ),
  });

  if (isConfirmed) {
    await mainApi.writeClipboardText(text);
  }
}

export async function labelSegmentDialog({ currentName, maxLength, simpleMode = false }: { currentName: string, maxLength: number, simpleMode?: boolean }) {
  const { value } = await getSwal().Swal.fire({
    showCancelButton: true,
    // Simple mode calls these clips and renames them, as the Clips panel's own rename does.
    title: simpleMode ? i18n.t('Rename clip') : i18n.t('Label current segment'),
    ...(simpleMode && { confirmButtonText: i18n.t('Rename'), inputPlaceholder: i18n.t('Clip name') }),
    inputValue: currentName,
    input: currentName.includes('\n') ? 'textarea' : 'text',
    inputValidator: (v: string) => (v.length > maxLength ? `${i18n.t('Max length')} ${maxLength}` : null),
  });
  return value;
}

export async function selectSegmentsByLabelDialog(currentName?: string | undefined) {
  const { value } = await getSwal().Swal.fire({
    showCancelButton: true,
    title: i18n.t('Select segments by label'),
    inputValue: currentName,
    input: 'text',
  });
  return value;
}

export const UnorderedList = ({ children }: { children: ReactNode }) => (
  <ul style={{ paddingLeft: '1em' }}>{children}</ul>
);
export const ListItem = ({ icon, iconColor, children, style }: { icon: ReactNode, iconColor?: string, children: ReactNode, style?: CSSProperties }) => (
  <li style={{ listStyle: 'none', color: iconColor, ...style }}>
    <span style={{ fontSize: '.8em', marginRight: '.3em' }}>{icon}</span>
    {children}
  </li>
);

export const Notices = ({ notices }: { notices: string[] }) => notices.map((msg) => (
  <ListItem key={msg} icon={<FaInfoCircle />} iconColor={primaryColor}>{msg}</ListItem>
));
export const Warnings = ({ warnings }: { warnings: string[] }) => warnings.map((msg) => (
  <ListItem key={msg} icon={<FaExclamationTriangle />} iconColor={warningColor}>{msg}</ListItem>
));
export const OutputIncorrectSeeHelpMenu = () => (
  <ListItem icon={<FaQuestionCircle />}>{i18n.t('If output does not look right, see the Help menu.')}</ListItem>
);

export async function askForPlaybackRate({ detectedFps, outputPlaybackRate }: { detectedFps: number | undefined, outputPlaybackRate: number }) {
  const fps = detectedFps || 1;
  const currentFps = fps * outputPlaybackRate;

  function parseValue(v: string) {
    if (v.trim() === '') return 1; // default to 1 if empty

    // allow e.g. 30000/1001, which parseFloat read as 30000 (a 1000 times faster export)
    const newFps = v.includes('/') ? parseRatio(v) : parseFloat(v);
    if (newFps != null && !Number.isNaN(newFps) && newFps > 0) {
      return newFps / fps;
    }
    return undefined;
  }

  const { value, isConfirmed } = await getSwal().Swal.fire<string>({
    title: i18n.t('Change FPS'),
    input: 'text',
    inputValue: currentFps.toFixed(5),
    text: i18n.t('This option lets you losslessly change the speed at which media players will play back the exported file. For example if you double the FPS, the playback speed will double (and duration will halve), however all the frames will be intact and played back (but faster). Be careful not to set it too high, as the player might not be able to keep up (playback CPU usage will increase proportionally to the speed!)'),
    showCancelButton: true,
    inputValidator: (v) => {
      const parsed = parseValue(v);
      if (parsed != null) return null;
      return i18n.t('Please enter a valid number.');
    },
  });

  if (!isConfirmed || value == null) return undefined;

  return parseValue(value);
}

export async function promptDownloadMediaUrl(outPath: string) {
  const { value } = await getSwal().Swal.fire<string>({
    title: i18n.t('Open media from URL'),
    input: 'text',
    inputPlaceholder: 'https://example.com/video.m3u8',
    text: i18n.t('Losslessly download a whole media file from the specified URL, mux it into an mkv file and open it in ClipPress. This can be useful if you need to download a video from a website, e.g. a HLS streaming video. For example in Chrome you can open Developer Tools and view the network traffic, find the playlist (e.g. m3u8) and copy paste its URL here.'),
    showCancelButton: true,
  });

  if (!value) return false;

  await mainApi.downloadMediaUrl(value, outPath);
  return true;
}


export async function deleteFiles({ paths, deleteIfTrashFails, protectedPaths = [], signal, runDeletion = async (_path, deletion) => deletion() }: {
  paths: string[],
  deleteIfTrashFails?: boolean | undefined,
  /** Only ever moved to the trash, never deleted permanently (the original recording). */
  protectedPaths?: string[] | undefined,
  signal: AbortSignal,
  /** Runs each attempt to delete a file (moving it to the trash, or deleting it). By default, at once. */
  runDeletion?: ((path: string, deletion: () => Promise<void>) => Promise<void>) | undefined,
}) {
  const failedToTrashFiles: string[] = [];

  // eslint-disable-next-line no-restricted-syntax
  for (const path of paths) {
    signal.throwIfAborted();
    try {
      // eslint-disable-next-line no-await-in-loop
      await runDeletion(path, async () => trashFile(path));
    } catch (err) {
      console.error(err);
      failedToTrashFiles.push(path);
    }
  }

  if (failedToTrashFiles.length === 0) return; // All good!

  const keptFiles = failedToTrashFiles.filter((path) => protectedPaths.includes(path));
  const deletableFiles = failedToTrashFiles.filter((path) => !protectedPaths.includes(path));

  if (keptFiles.length > 0) {
    await getSwal().Swal.fire({
      icon: 'info',
      text: i18n.t('The original recording could not be moved to the Recycle Bin, so ClipPress kept it: {{file}}', { file: keptFiles.map((path) => basename(path)).join(', ') }),
    });
  }

  if (deletableFiles.length === 0) return;

  if (!deleteIfTrashFails) {
    const { value } = await getSwal().Swal.fire({
      icon: 'warning',
      text: i18n.t('These files could not be moved to the Recycle Bin. Delete them permanently? {{files}}', { files: deletableFiles.map((path) => basename(path)).join(', ') }),
      confirmButtonText: i18n.t('Permanently delete'),
      showCancelButton: true,
      focusCancel: true,
    });
    if (!value) return;
  }

  await pMap(deletableFiles, async (path) => runDeletion(path, async () => {
    await unlinkWithRetry(path, { signal });
  }), { concurrency: 5 });
}


const savingBeforeClosePopupClass = 'clippress-saving-before-close';

/** Shown while the project is still being saved when the window is closing. Closes itself when `signal` aborts. */
export async function showSavingBeforeClose(signal: AbortSignal): Promise<UserCloseChoice> {
  const { Swal } = getSwal();
  const result = Swal.fire({
    icon: 'info',
    title: i18n.t('Saving your project'),
    text: i18n.t('ClipPress will close as soon as your latest changes are saved.'),
    showConfirmButton: false,
    showDenyButton: true,
    denyButtonText: i18n.t('Quit without saving'),
    showCancelButton: true,
    cancelButtonText: i18n.t('Cancel'),
    allowOutsideClick: false,
    customClass: { popup: savingBeforeClosePopupClass },
  });
  // Only close this notice, not a dialog that has replaced it meanwhile.
  const onAbort = () => { if (Swal.getPopup()?.classList.contains(savingBeforeClosePopupClass)) Swal.close(); };
  signal.addEventListener('abort', onAbort, { once: true });
  try {
    const { isDenied } = await result;
    return isDenied ? 'discard' : 'cancel';
  } finally {
    signal.removeEventListener('abort', onAbort);
  }
}

/** Asks what to do when the project could not be saved while the window is closing. */
export async function askAfterFailedSaveBeforeClose(failures: ProjectSaveFailure[]): Promise<UserCloseChoice | 'retry'> {
  const { isConfirmed, isDenied } = await getSwal().ReactSwal.fire({
    icon: 'error',
    title: i18n.t('Your latest changes could not be saved'),
    html: (
      <div style={{ textAlign: 'left' }}>
        <p>{i18n.t('ClipPress could not write the project file. You can try again, or cancel and keep working, for example after freeing up disk space.')}</p>
        {failures.map(({ path, error }) => (
          <p key={path} style={{ fontSize: '.85em', wordBreak: 'break-all' }}>
            {path !== '' && <><b>{path}</b><br /></>}
            {error instanceof Error ? error.message : String(error)}
          </p>
        ))}
      </div>
    ),
    showDenyButton: true,
    showCancelButton: true,
    confirmButtonText: i18n.t('Try again'),
    denyButtonText: i18n.t('Quit without saving'),
    cancelButtonText: i18n.t('Cancel'),
    allowOutsideClick: false,
  });
  if (isConfirmed) return 'retry';
  if (isDenied) return 'discard';
  return 'cancel';
}

export function toastError(err: unknown) {
  console.error('toastError', err);
  const text = err instanceof Error ? err.message : String(err);
  const textTruncated = text.slice(0, 300);
  getSwal().toast.fire({ icon: 'error', title: i18n.t('Error'), text: textTruncated });
}

export function mustDisallowVob() {
  // Because Apple is being nazi about the ability to open "copy protected DVD files"
  if (isMasBuild) {
    getSwal().toast.fire({ icon: 'error', text: 'Unfortunately .vob files are not supported in the App Store version of ClipPress due to Apple restrictions' });
    return true;
  }
  return false;
}
