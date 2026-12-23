import type {
  CSSProperties,
  ReactEventHandler,
  FocusEventHandler,
  DragEventHandler,
} from 'react';
import { Fragment, lazy, memo, Suspense, useEffect, useState, useCallback, useRef, useMemo, useSyncExternalStore } from 'react';
import { FaRegTimesCircle } from 'react-icons/fa';
import { MdRotate90DegreesCcw } from 'react-icons/md';
import { AnimatePresence, MotionConfig } from 'motion/react';
import i18n from 'i18next';
import { produce } from 'immer';
import screenfull from 'screenfull';
import type { IpcRendererEvent } from 'electron';
import { FiDownload } from 'react-icons/fi';
import fromPairs from 'lodash/fromPairs';
import sum from 'lodash/sum';
import omit from 'lodash/omit';
import invariant from 'tiny-invariant';
import type { SweetAlertOptions } from 'sweetalert2';
import { nanoid } from 'nanoid';
import useTranslation from './hooks/useTranslation';

import useTimelineScroll from './hooks/useTimelineScroll';
import useUserSettingsRoot from './hooks/useUserSettingsRoot';
import { startLanguage } from './i18n';
import useLastDefined from './hooks/useLastDefined';
import useStaysMounted from './hooks/useStaysMounted';
import useFfmpegOperations, {
  maybeMkDeepOutDir,
  OutputNotWritableError,
} from './hooks/useFfmpegOperations';
import useKeyframes from './hooks/useKeyframes';
import useClipStartKeyframes from './hooks/useClipStartKeyframes';
import useKeyframeStepper from './hooks/useKeyframeStepper';
import useWaveform from './hooks/useWaveform';
import useKeyboard from './hooks/useKeyboard';
import useFileFormatState from './hooks/useFileFormatState';
import useFrameCapture from './hooks/useFrameCapture';
import useSegments from './hooks/useSegments';
import useDirectoryAccess from './hooks/useDirectoryAccess';

import type {
  UserSettingsContextType,
  AppContextType,
  SegColorsContextType,
} from './contexts';
import { UserSettingsContext, SegColorsContext, AppContext } from './contexts';

import NoFileLoaded from './NoFileLoaded';
import RecentFiles from './components/RecentFiles';
import AppChrome from './AppChrome';
import startupInfo from './startupInfo';
import MediaSourcePlayer from './MediaSourcePlayer';
import PreviewFailedCard from './components/PreviewFailedCard';
import TopMenu from './TopMenu';
import LastCommands from './LastCommands';
import StreamsSelector from './StreamsSelector';
import SegmentList from './SegmentList';
import Settings from './components/Settings';
import type { SettingsCategory } from './components/Settings';
import Timeline from './Timeline';
import BottomBar from './BottomBar';
import ExportConfirm from './components/ExportConfirm';
import TextOverlayEditor from './components/TextOverlayEditor';
import SegmentSpeedDialog from './components/SegmentSpeedDialog';
import addSizeLimitedStrategyNotes from './sizeLimitedResultNotes';
import { getPreviewSegment, getPreviewSegmentSpeed, getSegmentOutputDuration, getSegmentPlaybackRate, getSegmentSpeed, isSegmentSpeedValid } from './segmentSpeed';
import { isFrameLoopAhead, type PreviewFrame } from './previewPlaybackRate';
import SegmentCropPreview from './components/SegmentCropPreview';
import { fitCropToRatio, getCropOutputSize, getCropShapeOptions, getCropShapeRatio, getSegmentCrop, hasSegmentCrop } from './segmentCrop';
import type { CropShape, SegmentCrop } from './segmentCrop';
import { getRotatedVideoDimensions } from './textOverlays';
import { getArrangedPlaybackPieces, getPlayheadClip } from './timelineMap';
import type { PlayheadPlace } from './timelineMap';
import { addQuietStretch, getAddedSoundFactor, getExportedClipTimes, getExportLength, getExportSounds, getOutputTimeAt, getQuietFactor, hasExportSounds as hasSoundsToExport, removeQuietStretchAt } from './addedSounds';
import type { ClipFileTime } from './soundMix';
import { addedSoundBitrate, changesSound, getExportFileSounds, getSoundPlacement } from './soundMix';
import putSoundsIntoExports, { readClipFileTimes } from './exportSounds';
import useAddedSoundsPreview from './hooks/useAddedSoundsPreview';
import { getShapedVideoStream } from './sizeLimitedResolution';
import VolumeControl from './components/VolumeControl';
import PlaybackStreamSelector from './components/PlaybackStreamSelector';
import BatchFilesList from './components/BatchFilesList';
import ConcatDialog from './components/ConcatDialog';
import Working from './components/Working';
import type { ExportStrip } from './components/Working';
import OutputFormatSelect from './components/OutputFormatSelect';
import * as Dialog from './components/Dialog';

import runStartupCheck from './startupCheck';
import { darkModeTransition } from './colors';
import {
  exportSizeLimitedMerge,
  exportSizeLimitedSegment,
  wasEncodedOnGpu,
  getSideBySideProofKey,
  pickSizeLimitedStreams,
  prefetchEncoderCapabilities,
  prepareNewFfmpeg,
} from './sizeLimitedExport';
import { bytesPerMb } from './sizeLimitedPlanner';
import {
  buildSizeLimitedAutoFileNames as buildSizeLimitedAutoFileNamesRaw,
  createReservedFileNames,
  findAvailableSizeLimitedAutoFileName,
  getSizeLimitedMergedSuffixLabel,
  getSizeLimitedSeparateSuffixLabel,
  sizeLimitedFinalSizePlaceholder,
  type SizeLimitedAutoNameItem,
} from './sizeLimitedNaming';
import { resolveEffectiveSizeLimitedTransformSettings } from './sizeLimitedResolution';
import { getSegColor } from './util/colors';
import formatClockTime from './util/clockTime';
import { parseDuration } from './util/duration';
import type { FileFfprobeMeta } from './ffmpeg';
import {
  getStreamFps,
  isCuttingStart,
  isCuttingEnd,
  readFileFfprobeMeta,
  readFileFfprobeMetaCached,
  canFormatHoldSound,
  getDefaultOutFormat,
  setCustomFfPath as ffmpegSetCustomFfPath,
  isIphoneHevc,
  isProblematicAvc1,
  tryMapChaptersToEdl,
  getTimecodeFromStreams,
  createChaptersFromSegments,
  RefuseOverwriteError,
  extractSubtitleTrackToSegments,
  mapRecommendedDefaultFormat,
  getFfCommandLine,
  readKeyframesAroundTime,
} from './ffmpeg';
import { addDamagedStretch, createRecoveryBudget, getResumeTimes, reloadAt } from './damageRecovery';
import {
  shouldCopyStreamByDefault,
  getReadableSounds,
  isSpareSound,
  getRealVideoStreams,
  isAudioDefinitelyNotSupported,
  willPlayerProperlyHandleVideo,
  doesPlayerSupportHevcPlayback,
  getSubtitleStreams,
  enableVideoTrack,
  enableAudioTrack,
  canHtml5PlayerPlayStreams,
  isMatroska,
  isNeutralAudioGain,
  defaultAudioGainDb,
} from './util/streams';
import {
  exportEdlFile,
  readEdlFile,
  loadLlcProject,
  askForEdlImport,
  buildLlcProjectData,
  writeLlcProject,
} from './edlStore';
import { formatYouTube, getFrameCountRaw, formatTsvHuman } from './edlFormats';
import {
  getOutPath,
  getOutDir,
  dragPreventer,
  havePermissionToReadFile,
  resolvePathIfNeeded,
  getPathReadAccessError,
  findExistingHtml5FriendlyFile,
  filenamify,
  isOutOfSpaceError,
  readFileSize,
  readFileSizes,
  checkFileSizes,
  setDocumentTitle,
  readVideoTs,
  readDirRecursively,
  getImportProjectType,
  calcShouldShowWaveform,
  calcShouldShowKeyframes,
  mediaSourceQualities,
  isExecaError,
  getStdioString,
  isMuxNotSupported,
  getDownloadMediaOutPath,
  isAbortedError,
  moveExportWithRetry,
  shootConfetti,
  isMasBuild,
  isMac,
  isWindows,
  readFileStats,
  makeSourceFileAccessError,
  trashFile,
  appVersion,
  unlinkWithRetry,
  showItemInFolder,
} from './util';
import getSwal, { errorToast, showPlaybackFailedMessage } from './swal';
import { addRecentFile, removeRecentFile } from './util/recentFiles';
import { assertOutPathsNotSource, getMergeProtectedPaths, isSourcePath, makeSafeOutFileNames } from './util/sourceProtection';
import type { SourceSafeFileNameAdjustment } from './util/sourceProtection';
import { getWrittenExportPaths } from './util/exportResults';
import type { ExportedFile } from './util/exportResults';
import { askExtractFramesAsImages } from './dialogs/extractFrames';
import type { CleanupChoicesType } from './dialogs';
import {
  askForOutDir,
  askForImportChapters,
  askForFileOpenChoice,
  showDiskFull,
  showConcatFailedDialog,
  openYouTubeChaptersDialog,
  showRefuseToOverwrite,
  showOpenDialog,
  showMuxNotSupported,
  promptDownloadMediaUrl,
  showOutputNotWritable,
  deleteFiles,
  mustDisallowVob,
  toastError,
  showSavingBeforeClose,
  askAfterFailedSaveBeforeClose,
} from './dialogs';
import { openSendReportDialog } from './reporting';
import {
  sortSegments,
  convertSegmentsToChaptersWithGaps,
  hasAnySegmentOverlap,
  isDurationValid,
  getPlaybackAction,
  getSegmentTags,
  filterNonMarkers,
  isInitialSegment,
} from './segments';
import type {
  GenerateMergedOutFileNamesParams,
  GeneratedOutFileNames,
} from './util/outputNameTemplate';
import {
  generateCutFileNames as generateCutFileNamesRaw,
  generateCutMergedFileNames as generateCutMergedFileNamesRaw,
  generateMergedFileNames as generateMergedFileNamesRaw,
  defaultCutFileTemplate,
  defaultCutMergedFileTemplate,
  defaultMergedFileTemplate,
  defaultSizeLimitedCutFileTemplate,
  defaultSizeLimitedCutMergedFileTemplate,
  getOutputFileNameProblems,
} from './util/outputNameTemplate';
import {
  rightBarWidth,
  leftBarWidth,
  ffmpegExtractWindow,
  zoomMax,
} from './util/constants';
import BigWaveform from './components/BigWaveform';

import type {
  BatchFile,
  Chapter,
  CustomTagsByFile,
  EdlExportType,
  EdlFileType,
  EdlImportType,
  FfmpegCommandLog,
  AddedSound,
  FilesMeta,
  FileStats,
  OverlayClip,
  ParamsByStreamId,
  PlaybackMode,
  QuietStretch,
  SegmentBase,
  SegmentColorIndex,
  SegmentTags,
  SegmentToExport,
  SizeLimitedExecutionResult,
  SizeLimitedProgressMetadata,
  StateSegment,
} from './types';
import {
  goToTimecodeDirectArgsSchema,
  openFilesActionArgsSchema,
} from './types';
import type {
  CaptureFormat,
  KeyboardAction,
  ApiActionRequest,
  SizeLimitControlMode,
  SizeLimitPreset,
} from '../../common/types.js';
import type { FFprobeChapter, FFprobeStream } from '../../common/ffprobe.js';
import { parseFfprobeDuration } from '../../common/util.js';

import useLoading from './hooks/useLoading';
import useVideo from './hooks/useVideo';
import { useTimeSelector } from './timeStore';
import usePreviewAudioGain, { getClipVolumeFactorAt, getPreviewGainFactor } from './hooks/usePreviewAudioGain';
import type { PreviewClipVolume } from './hooks/usePreviewAudioGain';
import useUndoableState from './hooks/useUndoableState';
import EditHistoryOrder from './editHistoryOrder';
import type { EditDomainHistory } from './editHistoryOrder';
import useTimecode from './hooks/useTimecode';
import useSegmentsAutoSave from './hooks/useSegmentsAutoSave';
import { encodeLlcProjectFile, getProjectSegmentsToLoad, getProjectSounds, isUntouchedInitialSegment, noProjectSounds, withMediaDuration } from './llcProject';
import { getJoinedName, getJoinedStreams } from './addVideoAfter';
import { getKeptUndecodableSounds, isSoundCopied, withoutSounds } from './undecodableExport';
import type { UndecodableSound } from './undecodableExport';
import makeClipsAFewAtATime, { gpuClipsAtOnce } from './clipsSideBySide';
import type { ProjectSounds } from './llcProject';
import type { ProjectSession } from './projectAutoSave';
import saveBeforeClose from './saveBeforeClose';
import { setCloseRequestHandlers } from './closeRequests';
import { getFileOpenExtras, getFilesOpenExtras } from './fileOpenChoices';
import useSubtitles from './hooks/useSubtitles';
import useStreamsMeta from './hooks/useStreamsMeta';
import { bottomStyle, videoStyle } from './styles';
import PreviewSpinner from './components/PreviewSpinner';
import useFilmstrip from './hooks/useFilmstrip';
import pickExportFrames, { getExportClipSpans, pickExportWaveform } from './exportFrames';
import { getTimelineCacheKey } from './timelineCache';
import { getVideoDisplayAspect } from './filmstrip';
import { schedulePruneTimelineCache } from './timelineCacheIo';
import prefetchTimeline from './timelinePrefetch';
import TooltipLayer from './components/TooltipLayer';
import ClipsPanelTab from './components/ClipsPanelTab';
import MenuHost from './components/Menu';
import { pickHintKeyBindings } from './util/keyNames';
import { useAudioPeaksStore } from './hooks/useAudioPeaks';
import { useStoredValueWhile } from './valueStore';
import AudioTrackHeader from './components/AudioTrackHeader';
import ClipVolumePopover from './components/ClipVolumePopover';
import MagnifyLayer from './components/MagnifyLayer';
import { ShelfUpNext } from './components/Shelf';
import useShelf, { listShelfFolder } from './hooks/useShelf';
import useThumbnailStore from './hooks/useThumbnailStore';
import { useClipsFolder, useRecorderFolderOffer } from './hooks/useClipsFolder';
import ClipsFolderList from './components/ClipsFolderList';
import { buildShelfQueue, pickNextClip, rememberShelfExport, shelfPathKey, shelfThumbnailKey } from './shelf';
import formatSizeLimitedProgressText, { getSizeLimitedStageTitle } from './sizeLimitedProgressText';
import { findClipEdge, getEdgeSnapDistance } from './clipEdgeSnap';
import { isSelfFileDrag } from './selfFileDrag';
import type { ExportPhase } from './exportTitleLines';
import { findFreeFileName } from './util/clipFileNames';
import getMergePartNames from './mergePartNames';
import { getLastSettingsLabel, getQuickExportPresetLabel, isChaptersOnlyExport, resolveExportQuality } from './quickExport';
import type { QuickExport } from './quickExport';
import { normalizeQuickExportPresets } from '../../common/quickExport';
import { publicBugReportUrl } from '../../common/constants';
import { getProjectCopiesToRetire, getProjectLookupPaths, getProjectSavePaths, getProjectStoreEnv, isSameProjectPath } from './projectStore';
import { filterOwnProjectFiles, findProjectFiles, keepBackupCopies, keepCopiesAboutToBeReplaced, keepCopiesNotOpened, logProjectFiles, readNewestProjectCopy, recycleRecordingProjectCopies } from './projectFilesIo';
import { getClipsToRemove, pickClip, pickInBox } from './clipPicking';
import type { PickHow } from './clipPicking';
import { getProjectMediaCandidates, getProjectMediaOldPath } from './missingRecording';
import useProjectCleanup from './hooks/useProjectCleanup';
import useRelocateRecording from './hooks/useRelocateRecording';
import type { RelocatedRecording } from './hooks/useRelocateRecording';
import type { ProjectFileLocation } from '../../common/types';
import type { ClipVolumeChange } from './components/ClipVolumePopover';
import { combineAudioGain, isClipVolumeChanged, sanitizeClipGainDb } from './util/audioGain';
import type { ClipVolume } from './util/audioGain';
import { recycleOriginal, verifyExportedFiles } from './originalRecycling';
import type { FileIdentity } from './originalRecycling';
import { shouldCloseAfterExport, shouldRecycleEditsWithOriginal, shouldRecycleOriginalAfterExport } from './afterExportAction';
import { fileExists, identifyFile, probeOutput, statOutput } from './originalRecyclingIo';
import styles from './App.module.css';
import { DirectoryAccessDeclinedError, EmptyExportError, UnsupportedFileError, UserFacingError } from '../errors';
import SwalContainer from './components/SwalContainer';
import ErrorDialog from './components/ErrorDialog';
import useErrorHandling from './hooks/useErrorHandling';
import useStableHandlers from './hooks/useStableHandlers';
import GenericDialog, { useDialog } from './components/GenericDialog';
import useHtml5ify from './hooks/useHtml5ify';
import WhatsNew from './components/WhatsNew';
import UpdateNotice from './components/UpdateNotice';
import mainApi from './mainApi.js';
import createForwardJobProgress from './exportProgress';
import { getSizeLimitedMp3Settings, getSoundOnlyCopyFormat, isAudioMix, streamReachesTime } from './exportSegmentMath';
import { getGuaranteedSegments } from './segments';
import type { MixedAudioTrack } from './exportSegmentMath';
import type { AppEvent } from '../../main/index.js';

import {
  createDefaultTextOverlayClip,
  getVideoStreamRotation,
  isOverlayActiveAtTime,
  sanitizeOverlayClip,
} from './textOverlays';
import type { UndoableSetOptions } from './undoableHistory';

const electron = window.require('electron');

/** An export file smaller than this is empty: an MP4 header alone is a few hundred bytes, a second of sound several KB. */
const emptyExportBytes = 1024;
const { lstat, mkdir } = window.require('fs/promises');
const {
  parse: parsePath,
  join: pathJoin,
  basename,
  dirname,
} = window.require('path');

const { lossyMode, isLinux } = startupInfo;
// The page's own (not main's through remote, two blocking round trips each time the video's address is made).
const { pathToFileURL } = window.require('url');

const hevcPlaybackSupportedPromise = doesPlayerSupportHevcPlayback();
// eslint-disable-next-line unicorn/prefer-top-level-await
hevcPlaybackSupportedPromise.catch((err) => console.error(err));

function emitEvent(appEvent: AppEvent) {
  electron.ipcRenderer.send('appEvent', appEvent satisfies AppEvent);
}

/**
 * Says out loud that an output name was rewritten to keep it off a source file.
 *
 * The rewrite is a successful outcome, not a failure, so it goes in with the notices
 * rather than the warnings — but the user asked for one file name and got another, and
 * silently handing back a different file is how someone ends up unable to find it.
 */
function addSourceSafetyNotice(
  adjustments: readonly SourceSafeFileNameAdjustment[] | undefined,
  notices: Set<string>,
) {
  const [first] = adjustments ?? [];
  if (first == null) return;
  notices.add(
    i18n.t('Output name adjusted to avoid replacing the source file. Saved as "{{fileName}}".', {
      fileName: first.to,
    }),
  );
}

type EditDomain = 'segments' | 'overlays' | 'streamParams' | 'speedControls' | 'cropShape' | 'sounds';

// Not loaded at start, but once the start is over (below), so its first opening doesn't wait for it.
const loadKeyboardShortcuts = () => import('./components/KeyboardShortcuts');
const KeyboardShortcuts = lazy(loadKeyboardShortcuts);

// How often the shown progress can change at most (setProgress). The card's strip glides over the same time
// (Working.module.css, --progress-glide).
const progressStepMs = 250;

// The export card's title while the clips are cut from the recording.
const getCuttingText = (clipCount: number) => (clipCount > 1 ? i18n.t('Cutting your clips') : i18n.t('Cutting your clip'));

function App() {
  // For measuring startup (read by tests; costs nothing).
  useEffect(() => {
    performance.mark('clippress:app-mounted');
  }, []);
  const { t } = useTranslation();

  // Per project state
  const [ffmpegCommandLog, setFfmpegCommandLog] = useState<FfmpegCommandLog>(
    [],
  );
  const [rotation, setRotation] = useState(360);
  const [progress, setProgressNow] = useState<number>();
  // FFmpeg reports progress ten times a second, and each new value re-renders the whole editor, the window title and
  // the taskbar, using CPU the export could have: a few a second is all the card needs, its strip gliding between them.
  // A start, an end or a reset shows at once; in between, the latest value at most every progressStepMs.
  const progressThrottle = useRef<{ at: number, timer?: ReturnType<typeof setTimeout> | undefined }>({ at: 0 });
  const setProgress = useCallback((value: number | undefined) => {
    const throttle = progressThrottle.current;
    clearTimeout(throttle.timer);
    throttle.timer = undefined;
    const wait = throttle.at + progressStepMs - Date.now();
    if (value == null || value <= 0 || value >= 1 || wait <= 0) {
      throttle.at = Date.now();
      setProgressNow(value);
      return;
    }
    throttle.timer = setTimeout(() => {
      throttle.timer = undefined;
      throttle.at = Date.now();
      setProgressNow(value);
    }, wait);
  }, []);
  useEffect(() => () => clearTimeout(progressThrottle.current.timer), []);
  const [startTimeOffset, setStartTimeOffset] = useState(0);
  const [filePath, setFilePath] = useState<string>();
  // The recording the editor shows now, for work that waits for another to open (runEditedBatch).
  const filePathNowRef = useRef<string>();
  useEffect(() => {
    filePathNowRef.current = filePath;
  }, [filePath]);
  const openFilePathRef = useRef<string>();
  useEffect(() => {
    openFilePathRef.current = filePath;
  }, [filePath]);
  // The open of filePath, for autosave. Set and cleared together with filePath.
  const [projectSession, setProjectSession] = useState<ProjectSession>();
  const [currentClipName, setCurrentClipName] = useState<string>();
  const [fileDuration, setFileDuration] = useState<number>();
  const [externalFilesMeta, setExternalFilesMeta] = useState<FilesMeta>({});
  const [customTagsByFile, setCustomTagsByFile] = useState<CustomTagsByFile>(
    {},
  );
  // Ctrl+Z undoes the latest edit across segments, text, stream params (gain) and speed bars.
  const [editHistoryOrder] = useState(() => new EditHistoryOrder<EditDomain>());
  const [paramsByStreamId, setParamsByStreamId, streamParamsHistory] = useUndoableState<ParamsByStreamId>(
    new Map(),
    { tracker: editHistoryOrder.tracker('streamParams') },
  );
  const [overlayClips, setOverlayClips, overlayClipsHistory] = useUndoableState<OverlayClip[]>([], {
    tracker: editHistoryOrder.tracker('overlays'),
  });
  // The export's shape (Zoom / Crop's shape menu): one for the whole video; each clip's crop takes its ratio.
  const [cropShape, setCropShape, cropShapeHistory] = useUndoableState<CropShape>('original', {
    tracker: editHistoryOrder.tracker('cropShape'),
  });
  // Sounds added under the video and quiet stretches of the recording's own (Beta 7, the simple editor's sound lanes).
  const [sounds, setSounds, soundsHistory] = useUndoableState<ProjectSounds>(noProjectSounds, {
    tracker: editHistoryOrder.tracker('sounds'),
  });
  const [selectedOverlayId, setSelectedOverlayId] = useState<string>();
  // The text Add Text just made, typed into once its box shows (after Zoom / Crop closes, too).
  const [typeIntoOverlayId, setTypeIntoOverlayId] = useState<string>();
  const clearTypeIntoOverlay = useCallback(() => setTypeIntoOverlayId(undefined), []);
  const [detectedFps, setDetectedFps] = useState<number>();
  const [mainFileMeta, setMainFileMeta] = useState<{
    ffprobeMeta: FileFfprobeMeta;
    stats: FileStats;
  }>();
  const [streamsSelectorShown, setStreamsSelectorShown] = useState(false);
  const [concatDialogOpen, setConcatDialogOpen] = useState(false);
  /** What to do with a dropped file is being asked. */
  const [fileQuestionShown, setFileQuestionShown] = useState(false);
  const [zoomUnrounded, setZoom] = useState(1);
  const [shortestFlag, setShortestFlag] = useState(false);
  const [zoomWindowStartTime, setZoomWindowStartTime] = useState(0);
  const [activeVideoStreamIndex, setActiveVideoStreamIndex] = useState<number>();
  const [activeAudioStreamIndexes, setActiveAudioStreamIndexes] = useState<
    Set<number>
  >(new Set());
  const [activeSubtitleStreamIndex, setActiveSubtitleStreamIndex] = useState<number>();
  const [hideCompatPlayer, setHideCompatPlayer] = useState(false);
  const [compatPlayerFailed, setCompatPlayerFailed] = useState(false);
  const [exportConfirmOpen, setExportConfirmOpen] = useState(false);
  // The shelf's "Export N edited": the recordings the export options are open for (runEditedBatch).
  const [editedBatch, setEditedBatch] = useState<string[]>();
  // While it runs: its recordings and the files it has written so far, which no later export of it may replace.
  const [batchProtectedPaths, setBatchProtectedPaths] = useState<string[]>([]);
  const [cacheBuster, setCacheBuster] = useState(0);
  const [currentFileExportCount, setCurrentFileExportCount] = useState(0);

  const {
    fileFormat,
    setFileFormat,
    detectedFileFormat,
    setDetectedFileFormat,
    isCustomFormatSelected,
  } = useFileFormatState();

  // State per application launch
  const [ffmpegInfo, setFfmpegInfo] = useState<Awaited<ReturnType<typeof runStartupCheck>>>();
  const lastOpenedPathRef = useRef<string>();
  const loadGenerationRef = useRef(0);
  const [showRightBar, setShowRightBar] = useState(true);
  // The clip being renamed in place in the Clips panel; here so "Rename clip…" in the menu can start it too.
  const [renamingSegId, setRenamingSegId] = useState<string>();
  const [lastCommandsVisible, setLastCommandsVisible] = useState(false);
  const [settingsVisible, setSettingsVisible] = useState(false);
  const [settingsCategory, setSettingsCategory] = useState<SettingsCategory>('general');
  const [keyboardShortcutsVisible, setKeyboardShortcutsVisible] = useState(false);
  const keyboardShortcutsMounted = useStaysMounted(keyboardShortcutsVisible);
  const [keyboardShortcutsView, setKeyboardShortcutsView] = useState<'all'>();
  const [alwaysConcatMultipleFiles, setAlwaysConcatMultipleFiles] = useState(false);
  const [editingSegmentTagsSegmentIndex, setEditingSegmentTagsSegmentIndex] = useState<number>();
  const [editingSegmentTags, setEditingSegmentTags] = useState<SegmentTags>();
  const [mediaSourceQuality, setMediaSourceQuality] = useState(0);
  const [encBitrate, setEncBitrate] = useState<number | undefined>();
  const [exportCount, setExportCount] = useState(0);
  const [maxKeyframes, setMaxKeyframes] = useState(10000);

  const incrementMediaSourceQuality = useCallback(
    () => setMediaSourceQuality((v) => (v + 1) % mediaSourceQualities.length),
    [],
  );

  // Batch state / concat files
  const [batchFiles, setBatchFiles] = useState<BatchFile[]>([]);
  // The shelf's folder: the open clip's, kept after it closes so the next clip is one click away.
  const [shelfFolder, setShelfFolder] = useState<string>();
  // The clip the shelf counts on from: the open one, and after it closes still that one, so "Up next" on the
  // welcome screen is the clip after it and never the one just closed.
  const [shelfAnchorPath, setShelfAnchorPath] = useState<string>();
  // Recordings from the shelf that couldn't be opened this session (`shelfThumbnailKey`), so they aren't offered again.
  const [unopenableShelfKeys, setUnopenableShelfKeys] = useState<ReadonlySet<string>>(new Set());
  const [selectedBatchFiles, setSelectedBatchFiles] = useState<string[]>([]);

  const { root: allUserSettings, playbackVolume } = useUserSettingsRoot();
  const {
    captureFormat,
    keyframeCut,
    preserveMetadata,
    preserveMetadataOnMerge,
    preserveMovData,
    preserveChapters,
    movFastStart,
    avoidNegativeTs,
    autoMerge,
    timecodeFormat,
    invertCutSegments,
    autoExportExtraStreams,
    askBeforeClose,
    enableImportChapters,
    enableAskForFileOpenAction,
    autoSaveProjectFile,
    wheelSensitivity,
    waveformHeight,
    invertTimelineScroll,
    language,
    ffmpegExperimental,
    hideNotifications,
    hideOsNotifications,
    autoLoadTimecode,
    autoDeleteMergedSegments,
    exportConfirmEnabled,
    trashSourceAfterExport,
    trashProjectWithSource,
    copyAfterExport,
    playOnOpen,
    segmentsToChapters,
    simpleMode,
    cutFileTemplate,
    cutMergedFileTemplate,
    mergedFileTemplate,
    keyboardSeekAccFactor,
    keyboardNormalSeekSpeed,
    keyboardSeekSpeed2,
    keyboardSeekSpeed3,
    treatInputFileModifiedTimeAsStart,
    treatOutputFileModifiedTimeAsStart,
    outFormatLocked,
    safeOutputFileName,
    enableAutoHtml5ify,
    segmentsToChaptersOnly,
    keyBindings,
    enableSmartCut,
    customFfPath,
    projectFileLocation,
    enableOverwriteOutput,
    mouseBindings,
    captureFrameMethod,
    captureFrameQuality,
    captureFrameFileNameFormat,
    enableNativeHevc,
    cleanupChoices,
    darkMode,
    preferStrongColors,
    exportProgressStyle,
    outputFileNameMinZeroPadding,
    cutFromAdjustmentFrames,
    cutToAdjustmentFrames,
    waveformMode: waveformModePreference,
    filmstripEnabled,
    keyframesEnabled,
    ffmpegHwaccel,
    exportGpuAcceleration,
    exportEncodeMode,
    sizeLimitMb,
    sizeLimitControlMode,
    sizeLimitPreset,
    sizeLimitVideoFormat,
    sizeLimitSimpleResolution,
    sizeLimitSimpleResolutionTouched,
    sizeLimitSimpleFps,
    sizeLimitSimpleFpsTouched,
    sizeLimitAdvancedResolution,
    sizeLimitAdvancedFps,
    sizeLimitAdvancedEncoder,
    sizeLimitAdvancedTwoPass,
    sizeLimitAdvancedAv1CpuPreset,
    sizeLimitAdvancedAv1NvencPreset,
    sizeLimitAdvancedH264CpuPreset,
    sizeLimitAdvancedH264NvencPreset,
    sizeLimitAdvancedHevcCpuPreset,
    sizeLimitAdvancedHevcNvencPreset,
    sizeLimitSeparateNamingMode,
    sizeLimitMergedNamingMode,
    sizeLimitCutFileTemplate,
    sizeLimitCutMergedFileTemplate,
    quickExportPresets,
  } = allUserSettings.settings;
  const {
    setCaptureFormat,
    setCustomOutDir,
    setKeyframeCut,
    setPlaybackVolume,
    setExportConfirmEnabled,
    setSimpleMode,
    setOutFormatLocked,
    setSafeOutputFileName,
    setKeyBindings,
    resetShortcuts,
    setProjectFileLocation,
    setCleanupChoices,
    setTrashSourceAfterExport,
    toggleDarkMode,
    setWaveformMode,
    setFilmstripEnabled,
    setKeyframesEnabled,
    prefersReducedMotion,
    customOutDir,
    recentFiles,
    setRecentFiles,
    shelfExports,
    setShelfExports,
    shelfOrder,
    setShelfOrder,
    clipsFolder,
    setClipsFolder,
    setClipsFolderOfferDismissed,
  } = allUserSettings;
  const { clipsFolderOfferDismissed } = allUserSettings.settings;

  const { withErrorHandling, handleError, genericError, setGenericError } = useErrorHandling();

  const {
    showGenericDialog,
    genericDialog,
    closeGenericDialog,
    closeExportResultDialog,
    confirmDialog,
    openExportFinishedDialog,
    openExportFailedDialog,
    openCutFinishedDialog,
    openSizeLimitedFinishedDialog,
    openConcatFinishedDialog,
    openCleanupFilesDialog,
  } = useDialog();

  const effectiveSizeLimitedTransformSettings = useMemo(
    () => resolveEffectiveSizeLimitedTransformSettings({
      controlMode: sizeLimitControlMode,
      preset: sizeLimitPreset,
      simpleResolution: sizeLimitSimpleResolution,
      simpleResolutionTouched: sizeLimitSimpleResolutionTouched,
      simpleFps: sizeLimitSimpleFps,
      simpleFpsTouched: sizeLimitSimpleFpsTouched,
      advancedResolution: sizeLimitAdvancedResolution,
      advancedFps: sizeLimitAdvancedFps,
    }),
    [
      sizeLimitAdvancedFps,
      sizeLimitAdvancedResolution,
      sizeLimitControlMode,
      sizeLimitPreset,
      sizeLimitSimpleFps,
      sizeLimitSimpleFpsTouched,
      sizeLimitSimpleResolution,
      sizeLimitSimpleResolutionTouched,
    ],
  );

  // The binding a shortcut hint shows, of each action's: the first, but on a Mac one with Cmd and elsewhere one without
  // the Windows key, where there's such a one (the defaults pair each Ctrl shortcut with a Cmd/Windows key one).
  const keyBindingByAction = useMemo(() => pickHintKeyBindings(keyBindings, isMac), [keyBindings]);
  // The timeline's own right-click menu shows the keys its items have.
  const timelineMenuKeys = useMemo(() => ({
    setCutStart: keyBindingByAction['setCutStart']?.keys,
    setCutEnd: keyBindingByAction['setCutEnd']?.keys,
    goToTimecode: keyBindingByAction['goToTimecode']?.keys,
    changeSpeed: keyBindingByAction['changeCurrentSegmentSpeed']?.keys,
    crop: keyBindingByAction['editCurrentSegmentCrop']?.keys,
  }), [keyBindingByAction]);
  const clipMenuKeys = useMemo(() => ({
    rename: keyBindingByAction['labelCurrentSegment']?.keys,
    duplicate: keyBindingByAction['duplicateCurrentSegment']?.keys,
    remove: keyBindingByAction['removeSelectedClips']?.keys,
    add: keyBindingByAction['addSegment']?.keys,
    removeCutpoint: keyBindingByAction['removeCurrentCutpoint']?.keys,
    invertSelection: keyBindingByAction['invertSelectedSegments']?.keys,
  }), [keyBindingByAction]);
  const batchTipKeys = useMemo(() => ({
    convert: keyBindingByAction['convertFormatBatch']?.keys,
    merge: keyBindingByAction['concatBatch']?.keys,
    close: keyBindingByAction['closeBatch']?.keys,
  }), [keyBindingByAction]);

  const { working, setWorking, workingRef, abortWorking } = useLoading();
  const {
    videoRef,
    videoContainerRef,
    damagedStretchesRef,
    playbackRate,
    changeUserPlaybackRate,
    resetPlaybackRate: resetVideoPlaybackRate,
    setSegmentPreviewSpeed,
    outputPlaybackRate,
    setOutputPlaybackRate,
    timeStore,
    seekAbs,
    playingRef,
    getRelevantTime,
    setPlaying,
    onSeeked,
    onStartPlaying,
    setCommandedTime,
    setOutputPlaybackRateState,
    commandedTimeRef,
    onStopPlaying,
    onVideoAbort,
    setPlayerTime,
    playbackMode,
    setPlaybackMode,
    playbackModeRef,
    playing,
    play,
    pause,
    seekRel,
  } = useVideo({ filePath });

  // Dragging along the timeline pauses playback while it lasts and resumes it afterwards; a paused video stays paused.
  const resumeAfterScrubRef = useRef(false);
  const onTimelineScrubbingChange = useCallback((scrubbing: boolean) => {
    if (scrubbing) {
      resumeAfterScrubRef.current = playingRef.current;
      if (playingRef.current) pause();
      return;
    }
    if (resumeAfterScrubRef.current) {
      resumeAfterScrubRef.current = false;
      // The pause event may not have arrived yet on a very quick drag, so play() would think it's still playing.
      const video = videoRef.current;
      if (!playingRef.current) play();
      else if (video?.paused) video.play().catch((err) => console.error('Resuming after a scrub failed', err));
    }
  }, [pause, play, playingRef, videoRef]);

  const appDropRef = useRef<HTMLDivElement>(null);
  // The video is loading or waiting for data (shows a spinner over the preview after a short delay).
  const [videoBusy, setVideoBusy] = useState(false);
  // A recording's first frame comes before the work that reads the whole file again (its waveform), so the two don't
  // fight over the disk as it opens: that work waits for the video to load, 400 ms at most.
  const videoLoadedRef = useRef<{ path: string | undefined, waiters: { path: string, done: () => void }[] }>({ path: undefined, waiters: [] });
  // True while the player reloads past damaged frames (recoverFromDamage): its own events don't change the editor.
  const recoveringRef = useRef<string>();
  // Only for the recording being recovered: another one opened meanwhile gets its events as usual.
  const isRecovering = useCallback(() => recoveringRef.current != null && videoRef.current?.currentSrc === recoveringRef.current, [videoRef]);
  const whenVideoLoaded = useCallback((path: string) => new Promise<void>((resolve) => {
    if (videoLoadedRef.current.path === path) {
      resolve();
      return;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const waiter = { path, done: () => { clearTimeout(timer); resolve(); } };
    timer = setTimeout(() => {
      videoLoadedRef.current.waiters = videoLoadedRef.current.waiters.filter((w) => w !== waiter);
      resolve();
    }, 400);
    videoLoadedRef.current.waiters.push(waiter);
  }), []);
  // Settings > Editing > Start playing when a clip opens: the file it last started, so a reload doesn't start it again.
  const autoPlayedPathRef = useRef<string>();
  useEffect(() => {
    if (filePath == null) autoPlayedPathRef.current = undefined;
  }, [filePath]);
  const onVideoLoaded = useCallback((path: string | undefined) => {
    const loaded = videoLoadedRef.current;
    loaded.path = path;
    const ready = loaded.waiters.filter((w) => w.path === path);
    loaded.waiters = loaded.waiters.filter((w) => w.path !== path);
    ready.forEach((w) => w.done());
  }, []);
  // A file is being dragged over the window while a clip is open.
  const [fileDragActive, setFileDragActive] = useState(false);
  const {
    timecodePlaceholder,
    formatTimecode,
    formatTime,
    formatTimeAndFrames,
    parseTimecode,
    getFrameCount,
    promptTimecode,
  } = useTimecode({ detectedFps, timecodeFormat, showGenericDialog });
  const { loadSubtitle, subtitlesByStreamId, setSubtitlesByStreamId } = useSubtitles();

  const fileDurationNonZero = isDurationValid(fileDuration) ? fileDuration : 1;
  const zoom = Math.floor(zoomUnrounded);
  const zoomedDuration = isDurationValid(fileDuration)
    ? fileDuration / zoom
    : undefined;
  const zoomWindowEndTime = useMemo(
    () => (zoomedDuration != null ? zoomWindowStartTime + zoomedDuration : undefined),
    [zoomedDuration, zoomWindowStartTime],
  );

  // The simple editor: I and O lock onto a clip edge the playhead is just next to, so clips sit back to back. The
  // playhead goes to the edge (unless playing), and a short blue line on the timeline shows where.
  const getEdgeSnapDistanceNow = useCallback(() => (
    simpleMode && isDurationValid(fileDuration)
      ? getEdgeSnapDistance({ duration: fileDuration, zoom: zoomUnrounded, fps: detectedFps, laneWidthPx: document.querySelector('[data-timeline-scroller]')?.clientWidth })
      : undefined
  ), [detectedFps, fileDuration, simpleMode, zoomUnrounded]);
  const [edgeSnapCue, setEdgeSnapCue] = useState<{ time: number, id: number }>();
  const onEdgeSnap = useCallback((time: number) => {
    setEdgeSnapCue((previous) => ({ time, id: (previous?.id ?? 0) + 1 }));
    if (!playingRef.current) seekAbs(time);
  }, [playingRef, seekAbs]);
  useEffect(() => {
    if (edgeSnapCue == null) return undefined;
    const timer = setTimeout(() => setEdgeSnapCue(undefined), 900);
    return () => clearTimeout(timer);
  }, [edgeSnapCue]);

  useEffect(
    () => setDocumentTitle({ filePath, working: working?.text, progress }),
    [progress, filePath, working?.text],
  );

  useEffect(() => {
    mainApi.setProgressBar(progress ?? -1);
  }, [progress]);

  useEffect(() => {
    ffmpegSetCustomFfPath(customFfPath);
  }, [customFfPath]);

  const cutFileTemplateOrDefault = cutFileTemplate ?? defaultCutFileTemplate;
  const cutMergedFileTemplateOrDefault = cutMergedFileTemplate ?? defaultCutMergedFileTemplate;
  // Deliberately not cutFileTemplate: the lossless and size-limited templates are
  // separate settings, so editing one mode's name never rewrites the other's.
  const sizeLimitedCutFileTemplateOrDefault = sizeLimitCutFileTemplate ?? defaultSizeLimitedCutFileTemplate;
  const sizeLimitedCutMergedFileTemplateOrDefault = sizeLimitCutMergedFileTemplate ?? defaultSizeLimitedCutMergedFileTemplate;
  const mergedFileTemplateOrDefault = mergedFileTemplate ?? defaultMergedFileTemplate;

  // The page starts in the saved language (i18n.ts): only a change switches it (a switch re-renders every text).
  const pageLanguageRef = useRef(startLanguage);
  useEffect(() => {
    if (language !== pageLanguageRef.current) i18n.changeLanguage(language ?? undefined).catch(console.error);
    pageLanguageRef.current = language;
    electron.ipcRenderer.send('setLanguage', language);
  }, [language]);

  // The menus differ between simple and advanced mode.
  useEffect(() => {
    electron.ipcRenderer.send('setSimpleMode', simpleMode);
  }, [simpleMode]);

  // The window's native parts take a theme switch at once, not at the next start.
  useEffect(() => {
    electron.ipcRenderer.send('setDarkMode', darkMode);
  }, [darkMode]);

  const isFileOpened = !!filePath;

  const onOutputFormatUserChange = useCallback(
    (newFormat: string) => {
      setFileFormat(newFormat);
      if (outFormatLocked) {
        setOutFormatLocked(
          newFormat === detectedFileFormat ? undefined : newFormat,
        );
      }
    },
    [detectedFileFormat, outFormatLocked, setFileFormat, setOutFormatLocked],
  );

  const previewMuted = useSyncExternalStore(playbackVolume.subscribe, () => playbackVolume.get() === 0);
  const [initialPlaybackVolume] = useState(playbackVolume.get);
  const previousPlaybackVolume = useRef(initialPlaybackVolume);
  const toggleMuted = useCallback(() => {
    setPlaybackVolume((volume) => {
      if (volume === 0) {
        return previousPlaybackVolume.current || 1;
      }
      previousPlaybackVolume.current = volume;
      return 0;
    });
  }, [setPlaybackVolume]);

  // Advanced mode's Show thumbnails: the clips lane's filmstrip.
  const toggleShowThumbnails = useCallback(
    () => setFilmstripEnabled((v) => !v),
    [setFilmstripEnabled],
  );

  const hideAllNotifications = hideNotifications === 'all';

  const showNotification = useCallback(
    (opts: SweetAlertOptions) => {
      if (!hideAllNotifications) {
        getSwal().toast.fire(opts);
      }
    },
    [hideAllNotifications],
  );

  const showOsNotification = useCallback(
    (text: string) => {
      // Only when ClipPress isn't in front: otherwise the app shows it already, and Windows can take a moment to
      // show one, holding up the main process right when the result appears.
      if (hideOsNotifications == null && !document.hasFocus()) {
        // on Linux app name is not shown in notification, see https://github.com/mifi/lossless-cut/issues/2794
        if (isLinux) mainApi.sendOsNotification({ title: 'ClipPress', body: text });
        else mainApi.sendOsNotification({ title: text });
      }
    },
    [hideOsNotifications],
  );

  const toggleExportConfirmEnabled = useCallback(
    () => setExportConfirmEnabled((v) => {
      const newVal = !v;
      showNotification({
        text: newVal
          ? i18n.t('Export options will be shown before exporting.')
          : i18n.t('Export options will not be shown before exporting.'),
      });
      return newVal;
    }),
    [setExportConfirmEnabled, showNotification],
  );

  const toggleShowKeyframes = useCallback(() => {
    setKeyframesEnabled((old) => {
      const enabled = !old;
      if (enabled && !calcShouldShowKeyframes(zoomedDuration)) {
        showNotification({
          text: i18n.t(
            'Key frames will show on the timeline. You need to zoom in to view them',
          ),
        });
      }
      return enabled;
    });
  }, [setKeyframesEnabled, showNotification, zoomedDuration]);

  const appendLastCommandsLog = useCallback((command: string) => {
    setFfmpegCommandLog((old) => [...old, { command, time: new Date() }]);
  }, []);
  const appendFfmpegCommandLog = useCallback(
    (args: string[]) => appendLastCommandsLog(getFfCommandLine('ffmpeg', args)),
    [appendLastCommandsLog],
  );

  // The Clips panel slides only when the user hides or shows it (not as a recording opens or closes); the tab that brings
  // it back shows once it has gone.
  const [clipsPanelAnimated, setClipsPanelAnimated] = useState(false);
  const [clipsPanelGone, setClipsPanelGone] = useState(false);
  useEffect(() => {
    if (!clipsPanelAnimated) return undefined;
    const timer = setTimeout(() => setClipsPanelAnimated(false), 600);
    return () => clearTimeout(timer);
  }, [clipsPanelAnimated, showRightBar]);
  const toggleSegmentsList = useCallback(() => {
    setClipsPanelAnimated(true);
    setShowRightBar((v) => !v);
    // A rename left open when the panel closed would otherwise start again when it reopens.
    setRenamingSegId(undefined);
  }, []);
  useEffect(() => {
    if (showRightBar) setClipsPanelGone(false);
  }, [showRightBar]);

  const toggleSafeOutputFileName = useCallback(
    () => setSafeOutputFileName((v) => {
      if (v) {
        showNotification({
          icon: 'info',
          text: i18n.t(
            'Output file name will not be sanitized, and any special characters will be preserved. This may cause the export to fail and can cause other funny issues. Use at your own risk!',
          ),
        });
      }
      return !v;
    }),
    [setSafeOutputFileName, showNotification],
  );

  // Also when a recording opens: the <video> is only there once one is.
  useEffect(() => {
    const apply = () => { if (videoRef.current) videoRef.current.volume = playbackVolume.get(); };
    apply();
    return playbackVolume.subscribe(apply);
  }, [playbackVolume, videoRef, filePath]);

  const mainStreams = useMemo(
    () => mainFileMeta?.ffprobeMeta.streams ?? [],
    [mainFileMeta?.ffprobeMeta.streams],
  );
  const mainFileFormat = useMemo(
    () => mainFileMeta?.ffprobeMeta.format,
    [mainFileMeta?.ffprobeMeta.format],
  );
  const mainFileChapters = useMemo(
    () => mainFileMeta?.ffprobeMeta.chapters,
    [mainFileMeta?.ffprobeMeta.chapters],
  );

  const subtitleStreams = useMemo(
    () => getSubtitleStreams(mainStreams),
    [mainStreams],
  );
  const videoStreams = useMemo(
    () => getRealVideoStreams(mainStreams),
    [mainStreams],
  );
  // The sounds the editor plays, draws and changes: one FFmpeg can't decode is only ever copied by an export.
  const audioStreams = useMemo(
    () => getReadableSounds(mainStreams),
    [mainStreams],
  );

  const mainVideoStream = useMemo(() => videoStreams[0], [videoStreams]);
  const mainAudioStream = useMemo(() => audioStreams[0], [audioStreams]);

  // Cut's "the original too" never recycles the recording open here (src/main/cutFiles.ts).
  useEffect(() => {
    mainApi.setOpenRecording(filePath);
  }, [filePath]);

  // Without the extension: this names the exports, and "clip.mp4" looked like renaming the recording itself.
  useEffect(() => {
    setCurrentClipName(filePath != null ? parsePath(filePath).name : undefined);
  }, [filePath]);

  const exportBaseName = useMemo(() => {
    if (filePath == null) return undefined;

    const fallbackBaseName = parsePath(filePath).name;
    const trimmedClipName = currentClipName?.trim();
    if (trimmedClipName == null || trimmedClipName.length === 0) return fallbackBaseName;

    const sourceExt = parsePath(filePath).ext;
    if (sourceExt !== '' && trimmedClipName.toLowerCase().endsWith(sourceExt.toLowerCase())) {
      const baseName = trimmedClipName.slice(0, -sourceExt.length).trim();
      return baseName.length > 0 ? baseName : fallbackBaseName;
    }

    return trimmedClipName;
  }, [currentClipName, filePath]);

  const exportNamingSourcePath = useMemo(() => {
    if (filePath == null) return undefined;
    const { dir, ext } = parsePath(filePath);
    return pathJoin(dir, `${exportBaseName ?? parsePath(filePath).name}${ext}`);
  }, [exportBaseName, filePath]);

  /**
   * Files the running export reads from, and which therefore may never be a destination.
   * `exportNamingSourcePath` tracks the editable clip name rather than the file on disk,
   * so both spellings have to be protected. Added files (a mic, a sound) are read too.
   */
  const exportProtectedPaths = useMemo(
    () => [filePath, exportNamingSourcePath, ...Object.keys(externalFilesMeta), ...sounds.added.map((sound) => sound.path), ...batchProtectedPaths],
    [batchProtectedPaths, exportNamingSourcePath, externalFilesMeta, filePath, sounds.added],
  );

  const activeSubtitle = useMemo(
    () => (activeSubtitleStreamIndex != null
      ? subtitlesByStreamId[activeSubtitleStreamIndex]
      : undefined),
    [activeSubtitleStreamIndex, subtitlesByStreamId],
  );
  const activeVideoStream = useMemo(
    () => (activeVideoStreamIndex != null
      ? videoStreams.find((stream) => stream.index === activeVideoStreamIndex)
      : undefined) ?? mainVideoStream,
    [activeVideoStreamIndex, mainVideoStream, videoStreams],
  );
  const activeAudioStreams = useMemo(() => {
    let ret: FFprobeStream[] = [];
    if (activeAudioStreamIndexes.size > 0) ret = audioStreams.filter((stream) => activeAudioStreamIndexes.has(stream.index));
    if (ret.length === 0 && mainAudioStream != null) ret = [mainAudioStream];
    return ret;
  }, [activeAudioStreamIndexes, audioStreams, mainAudioStream]);
  const activeAudioGainByStreamId = useMemo<Record<number, number>>(
    () => Object.fromEntries(
      activeAudioStreams.flatMap((stream) => {
        const audioGainDb = (filePath != null
          ? paramsByStreamId.get(filePath)?.get(stream.index)?.audioGainDb
          : undefined) ?? 0;
        return isNeutralAudioGain(audioGainDb)
          ? []
          : [[stream.index, audioGainDb]];
      }),
    ),
    [activeAudioStreams, filePath, paramsByStreamId],
  );
  // The native player plays one audio track; with more, the FFmpeg-assisted player applies gain itself.
  const previewAudioGainControls = useMemo(
    () => activeAudioStreams.map((stream, index) => ({
      streamIndex: stream.index,
      label: activeAudioStreams.length === 1
        ? t('Main audio')
        : t('Audio {{index}}', { index: index + 1 }),
      audioGainDb: paramsByStreamId.get(filePath ?? '')?.get(stream.index)?.audioGainDb ?? defaultAudioGainDb,
    })),
    [activeAudioStreams, filePath, paramsByStreamId, t],
  );
  // The audio track's waveform is the first track's; a clip's popover says what it plays at when all tracks agree.
  const audioTrackGainDb = previewAudioGainControls[0]?.audioGainDb;
  const sharedTrackGainDb = previewAudioGainControls.every((control) => control.audioGainDb === audioTrackGainDb) ? audioTrackGainDb : undefined;
  const hasOverlayClips = overlayClips.length > 0;

  const updateOverlayClip = useCallback(
    (overlayId: string, updater: (clip: OverlayClip) => OverlayClip, undo?: UndoableSetOptions) => {
      // A burst of typing on one text box is one undo step; a drag passes its own gesture's key.
      setOverlayClips((existingClips) => existingClips.map((overlayClip) => (overlayClip.overlayId === overlayId
        ? sanitizeOverlayClip(updater(overlayClip), fileDuration)
        : overlayClip)), undo ?? { coalesceKey: `overlay:${overlayId}` });
    },
    [fileDuration, setOverlayClips],
  );

  const removeOverlayClip = useCallback((overlayId: string) => {
    setOverlayClips((existingClips) => existingClips.filter((overlayClip) => overlayClip.overlayId !== overlayId));
    setSelectedOverlayId((existingOverlayId) => (existingOverlayId === overlayId ? undefined : existingOverlayId));
  }, [setOverlayClips]);

  const addTextOverlay = useCallback(() => {
    if (mainVideoStream == null) return;
    const currentTime = getRelevantTime();
    const overlayClip = createDefaultTextOverlayClip({
      currentTime,
      fileDuration,
      overlayId: nanoid(),
      // A text makes room for other texts only: it can sit over a Magnify.
      existingClips: overlayClips.filter((clip) => clip.type === 'text'),
    });
    setOverlayClips((existingClips) => [...existingClips, overlayClip]);
    setSelectedOverlayId(overlayClip.overlayId);
    setTypeIntoOverlayId(overlayClip.overlayId);
    // Moved past a text already under the playhead: go to the new one, so it shows in the preview ready to edit.
    if (overlayClip.start !== currentTime) seekAbs(overlayClip.start);
  }, [fileDuration, getRelevantTime, mainVideoStream, overlayClips, seekAbs, setOverlayClips]);

  useEffect(() => {
    if (selectedOverlayId == null) return;
    if (
      overlayClips.some(
        (overlayClip) => overlayClip.overlayId === selectedOverlayId,
      )
    ) return;
    setSelectedOverlayId(undefined);
  }, [overlayClips, selectedOverlayId]);

  useEffect(() => {
    if (selectedOverlayId == null) return undefined;
    const overlayId = selectedOverlayId;

    function onKeyDown(event: KeyboardEvent) {
      if (exportConfirmOpen || streamsSelectorShown || settingsVisible || keyboardShortcutsVisible) return;
      if (event.key !== 'Delete' && event.key !== 'Backspace') return;
      if (event.altKey || event.ctrlKey || event.metaKey) return;

      const { target } = event;
      if (
        target instanceof HTMLInputElement
        || target instanceof HTMLTextAreaElement
        || target instanceof HTMLSelectElement
        || (target instanceof HTMLElement && target.isContentEditable)
      ) {
        return;
      }
      // Keys pressed in a dialog or menu (e.g. on a sweetalert2 dialog's buttons) are theirs.
      if (target instanceof Element && target.closest('[role="dialog"], [role="alertdialog"], [role="menu"], .swal2-container') != null) return;

      event.preventDefault();
      event.stopPropagation();
      removeOverlayClip(overlayId);
    }

    // Capture on window, ahead of the editor's shortcuts (a bubbling listener on document), so the
    // key deletes the selected text and doesn't also remove a cut point (Backspace is bound to that).
    window.addEventListener('keydown', onKeyDown, { capture: true });
    return () => window.removeEventListener('keydown', onKeyDown, { capture: true });
  }, [exportConfirmOpen, keyboardShortcutsVisible, removeOverlayClip, selectedOverlayId, settingsVisible, streamsSelectorShown]);

  // 360 means we don't modify rotation gtrgt
  const isRotationSet = rotation !== 360;
  const effectiveRotation = useMemo(
    () => (isRotationSet
      ? rotation
      : getVideoStreamRotation(activeVideoStream)),
    [isRotationSet, activeVideoStream, rotation],
  );
  // The picture as it shows (turned), and the crops' ratio for the export's shape (1: the recording's own).
  const shownVideoSize = useMemo(() => (activeVideoStream?.width != null && activeVideoStream.height != null
    ? getRotatedVideoDimensions({ width: activeVideoStream.width, height: activeVideoStream.height, rotation: effectiveRotation })
    : undefined), [activeVideoStream?.height, activeVideoStream?.width, effectiveRotation]);
  const cropRatio = shownVideoSize != null ? getCropShapeRatio(cropShape, shownVideoSize.width, shownVideoSize.height) : 1;
  const cropShapeOptions = useMemo(() => (shownVideoSize != null ? getCropShapeOptions(shownVideoSize.width, shownVideoSize.height) : []), [shownVideoSize]);
  // Texts sit on the exported picture: the shape's, when there is one.
  const textFrame = useMemo(() => {
    if (activeVideoStream?.width == null || activeVideoStream.height == null) return undefined;
    if (cropShape === 'original' || shownVideoSize == null) return { width: activeVideoStream.width, height: activeVideoStream.height, rotation: effectiveRotation };
    return { ...getCropOutputSize(cropRatio, shownVideoSize.width, shownVideoSize.height), rotation: undefined };
  }, [activeVideoStream?.height, activeVideoStream?.width, cropRatio, cropShape, effectiveRotation, shownVideoSize]);
  // A new shape keeps each text as wide on the picture as it was (a text's width is a share of the picture's, which a
  // narrower shape would squeeze), in the same undo step.
  const changeCropShape = useCallback((shape: CropShape) => {
    if (shownVideoSize == null || shape === cropShape) {
      setCropShape(shape);
      return;
    }
    const before = getCropOutputSize(cropRatio, shownVideoSize.width, shownVideoSize.height);
    const after = getCropOutputSize(getCropShapeRatio(shape, shownVideoSize.width, shownVideoSize.height), shownVideoSize.width, shownVideoSize.height);
    const widthScale = (before.width / before.height) / (after.width / after.height);
    editHistoryOrder.group(() => {
      setCropShape(shape);
      if (overlayClips.length > 0) {
        setOverlayClips((clips) => clips.map((clip) => {
          // Only texts: a Magnify's part and copy are both shares of the picture, and stay in step as they are.
          if (clip.type !== 'text') return clip;
          const width = Math.min(1, clip.box.width * widthScale);
          const middle = clip.box.x + clip.box.width / 2;
          return { ...clip, box: { ...clip.box, width, x: Math.min(Math.max(0, middle - width / 2), 1 - width) } };
        }));
      }
    });
  }, [cropRatio, cropShape, editHistoryOrder, overlayClips.length, setCropShape, setOverlayClips, shownVideoSize]);

  const zoomAbs = useCallback(
    (fn: (v: number) => number) => setZoom((z) => Math.min(Math.max(fn(z), 1), zoomMax)),
    [],
  );
  const zoomRel = useCallback(
    (rel: number) => zoomAbs((z) => z + rel * (1 + z / 10)),
    [zoomAbs],
  );

  const comfortZoom = isDurationValid(fileDuration)
    ? Math.max(fileDuration / 100, 1)
    : undefined;
  const timelineToggleComfortZoom = useCallback(() => {
    if (!comfortZoom) return;

    zoomAbs((prevZoom) => {
      if (prevZoom === 1) return comfortZoom;
      return 1;
    });
  }, [comfortZoom, zoomAbs]);

  const maxLabelLength = safeOutputFileName ? 100 : 500;

  const checkFileOpened = useCallback(() => {
    if (isFileOpened) return true;
    getSwal().toast.fire({
      icon: 'info',
      title: i18n.t('You need to open a media file first'),
    });
    return false;
  }, [isFileOpened]);

  const {
    cutSegments,
    cutSegmentsHistory,
    createSegmentsFromKeyframes,
    shuffleSegments,
    detectBlackScenes,
    detectSilentScenes,
    detectSceneChanges,
    removeSegment,
    removeSegments,
    resetToWholeRecording,
    invertAllSegments,
    fillSegmentsGaps,
    combineOverlappingSegments,
    combineSelectedSegments,
    shiftAllSegmentTimes,
    alignSegmentTimesToKeyframes,
    updateSegOrder,
    updateSegOrders,
    arrangeSegment,
    reorderSegsByStartTime,
    addSegment,
    setCutStart,
    setCutEnd,
    labelSegment,
    splitCurrentSegment,
    focusSegmentAtCursor,
    selectSegmentsAtCursor,
    createNumSegments,
    createFixedDurationSegments,
    createFixedByteSizedSegments,
    createRandomSegments,
    getSegEstimatedSize,
    haveInvalidSegs,
    currentSegIndexSafe,
    currentCutSeg,
    inverseCutSegments,
    clearSegments,
    clearSegColorCounter,
    loadCutSegments,
    setCutTime,
    setCurrentSegIndex,
    labelSelectedSegments,
    deselectAllSegments,
    selectAllSegments,
    selectOnlyCurrentSegment,
    toggleCurrentSegmentSelected,
    invertSelectedSegments,
    removeSelectedSegments,
    selectSegmentsByLabel,
    selectSegmentsByExpr,
    selectAllMarkers,
    mutateSegmentsByExpr,
    toggleSegmentSelected,
    selectOnlySegment,
    selectedSegments,
    segmentsOrInverse,
    segmentsToExport,
    duplicateCurrentSegment,
    duplicateSegment,
    updateSegAtIndex,
    findSegmentsAtCursor,
    maybeCreateFullLengthSegment,
    currentCutSegOrWholeTimeline,
    segColorCounter,
  } = useSegments({
    getEdgeSnapDistance: getEdgeSnapDistanceNow,
    onEdgeSnap,
    filePath,
    workingRef,
    setWorking,
    setProgress,
    videoStream: activeVideoStream,
    fileDuration,
    getRelevantTime,
    maxLabelLength,
    checkFileOpened,
    invertCutSegments,
    segmentsToChaptersOnly,
    timecodePlaceholder,
    parseTimecode,
    appendFfmpegCommandLog,
    fileDurationNonZero,
    mainFileMeta: mainFileMeta?.ffprobeMeta,
    seekAbs,
    activeVideoStreamIndex,
    activeAudioStreamIndexes,
    handleError,
    showGenericDialog,
    simpleMode,
    ffmpegHwaccel,
    editTracker: editHistoryOrder.tracker('segments'),
    cropRatio,
  });

  const [speedControlsBySegment, setSpeedControlsBySegment, speedControlsHistory] = useUndoableState<Record<string, boolean>>({}, {
    tracker: editHistoryOrder.tracker('speedControls'),
  });

  const editHistories = useMemo<Record<EditDomain, EditDomainHistory>>(() => ({
    segments: cutSegmentsHistory,
    overlays: overlayClipsHistory,
    streamParams: streamParamsHistory,
    speedControls: speedControlsHistory,
    cropShape: cropShapeHistory,
    sounds: soundsHistory,
  }), [cropShapeHistory, cutSegmentsHistory, overlayClipsHistory, soundsHistory, speedControlsHistory, streamParamsHistory]);
  // Clips picked in the Clips panel (Ctrl or Shift+click, a selection box), for Delete; with none picked, Delete takes
  // the selected clip. Apart from a segment's own `selected`, which is whether it goes in the export.
  const [pickedClipIds, setPickedClipIds] = useState<readonly string[]>([]);
  const clipIds = useMemo(() => cutSegments.map((segment) => segment.segId), [cutSegments]);
  const pickedClips = useMemo(() => clipIds.filter((id) => pickedClipIds.includes(id)), [clipIds, pickedClipIds]);
  const onClipClick = useCallback((index: number, how: PickHow = 'one') => {
    const clicked = cutSegments[index];
    if (clicked == null) return;
    setSelectedOverlayId(undefined);
    // Advanced mode has its own selection (the export ticks).
    const next = pickClip({ ids: clipIds, picked: pickedClips, currentId: cutSegments[currentSegIndexSafe]?.segId, clickedId: clicked.segId, how: simpleMode ? how : 'one' });
    setPickedClipIds(next.picked);
    setCurrentSegIndex(Math.max(0, clipIds.indexOf(next.currentId)));
  }, [clipIds, currentSegIndexSafe, cutSegments, pickedClips, setCurrentSegIndex, simpleMode]);
  const onPickClipsInBox = useCallback((touched: readonly string[], additive: boolean, before: readonly string[]) => {
    setPickedClipIds(pickInBox({ ids: clipIds, before, touched, additive }));
  }, [clipIds]);
  const removeSelectedClips = useCallback(() => {
    if (invertCutSegments || workingRef.current) return;
    // The untouched whole recording is what's left with nothing to remove.
    if (cutSegments.length === 1 && cutSegments[0]!.initial) return;
    const ids = getClipsToRemove({ ids: clipIds, picked: pickedClips, currentId: cutSegments[currentSegIndexSafe]?.segId });
    if (ids.length === 0) return;
    removeSegments(ids);
    setPickedClipIds([]);
  }, [clipIds, currentSegIndexSafe, cutSegments, invertCutSegments, pickedClips, removeSegments, workingRef]);

  /**
   * Back to the recording as it opened: one clip of the whole recording, no text, the track volume as it was. App
   * settings and the recording stay. One Ctrl+Z brings it all back, and the saved edits are kept as a backup copy first
   * (`.replaced-<time>`, retired by the daily clean-up after 30 days); then the fresh state autosaves like any edit.
   */
  const startOver = useCallback(async () => {
    if (filePath == null || workingRef.current) return;
    const savePaths = getProjectSavePaths(filePath, projectFileLocation, customOutDir, getProjectStoreEnv());
    // Busy (quietly) while the saved edits are copied: nothing else opens meanwhile. Cancel (shown if it takes a
    // while) leaves the clips as they are.
    const abortController = new AbortController();
    setWorking({ text: i18n.t('Starting over'), quiet: true, abortController });
    let kept: boolean;
    try {
      kept = await keepBackupCopies([...savePaths, ...(projectSession?.loadedProjectPath != null ? [projectSession.loadedProjectPath] : [])]);
    } finally {
      setWorking(undefined);
    }
    if (abortController.signal.aborted) return;
    // Without a copy, the edits autosave replaces could only come back by undo, and not after the recording closes.
    if (!kept) {
      errorToast(i18n.t('Could not keep a copy of your edits, so nothing was changed.'));
      return;
    }
    editHistoryOrder.group(() => {
      resetToWholeRecording();
      setOverlayClips([]);
      setSounds(noProjectSounds);
      setCropShape('original');
      setParamsByStreamId((existing) => {
        const params = existing.get(filePath);
        if (params == null || ![...params.values()].some((streamParams) => streamParams.audioGainDb != null)) return existing;
        const next = new Map(existing);
        next.set(filePath, new Map([...params].map(([streamIndex, streamParams]) => [streamIndex, omit(streamParams, 'audioGainDb')])));
        return next;
      });
      setSpeedControlsBySegment({});
    });
    setPickedClipIds([]);
    setSelectedOverlayId(undefined);
    setCurrentSegIndex(0);
  }, [customOutDir, editHistoryOrder, filePath, projectFileLocation, projectSession?.loadedProjectPath, resetToWholeRecording, setCropShape, setCurrentSegIndex, setOverlayClips, setParamsByStreamId, setSounds, setSpeedControlsBySegment, setWorking, workingRef]);

  const [editingSpeedSegmentId, setEditingSpeedSegmentId] = useState<string>();
  const editingSpeedSegment = cutSegments.find((segment) => segment.segId === editingSpeedSegmentId);
  const speedDialogSegment = useLastDefined(editingSpeedSegment);
  // Retimed segments show their speed bar until hidden; Ctrl+R toggles it like Resolve's retime controls.
  const speedControlsSegmentIds = useMemo(() => new Set(invertCutSegments ? [] : cutSegments
    .filter((segment) => segment.end != null && (speedControlsBySegment[segment.segId] ?? getSegmentSpeed(segment) !== 1))
    .map((segment) => segment.segId)), [cutSegments, invertCutSegments, speedControlsBySegment]);
  const hasSegmentSpeedChanges = segmentsOrInverse.selected.some((segment) => getSegmentSpeed(segment) !== 1);
  // A shape crops every clip, so like a crop it means re-encoding.
  const hasSegmentCropChanges = cropShape !== 'original' || segmentsOrInverse.selected.some((segment) => hasSegmentCrop(segment));
  const hasSegmentVolumeChanges = segmentsOrInverse.selected.some((segment) => isClipVolumeChanged(segment));
  // Clip volumes play through the native player too (with the FFmpeg-assisted player they're only in the export).
  const previewClipVolumes = useMemo<PreviewClipVolume[]>(() => {
    const quiet = sounds.recordingQuiet;
    // Clips that are cut away have no volume of their own.
    const louder = invertCutSegments ? [] : cutSegments;
    if (quiet.length === 0 && !louder.some((segment) => segment.end != null && isClipVolumeChanged(segment))) return [];
    // Where clips overlap, the same one wins as for the speed preview: the selected clip, then the first one.
    const active = louder[currentSegIndexSafe];
    const ordered = active != null ? [active, ...louder.filter((segment) => segment !== active)] : louder;
    const clipVolumes = ordered.flatMap((segment) => (segment.end != null
      ? [{ start: segment.start, end: segment.end, factor: getPreviewGainFactor(combineAudioGain(undefined, segment)) }]
      : []));
    // Quiet stretches of the recording's sound (Beta 7) first, on top of the clip's volume: split where clips begin or end.
    const quietVolumes = quiet.flatMap((stretch) => {
      const edges = [...new Set([stretch.start, stretch.end, ...clipVolumes.flatMap((clip) => [clip.start, clip.end]).filter((time) => time > stretch.start && time < stretch.end)])].sort((a, b) => a - b);
      return edges.slice(0, -1).map((start, i) => {
        const end = edges[i + 1]!;
        return { start, end, factor: getQuietFactor(stretch) * getClipVolumeFactorAt(clipVolumes, (start + end) / 2) };
      });
    });
    return [...quietVolumes, ...clipVolumes];
  }, [currentSegIndexSafe, cutSegments, invertCutSegments, sounds.recordingQuiet]);
  usePreviewAudioGain(videoRef, activeAudioStreams.length === 1 ? activeAudioGainByStreamId[activeAudioStreams[0]!.index] : undefined, filePath, previewClipVolumes);
  const [editingCropSegmentId, setEditingCropSegmentId] = useState<string>();
  // Finishes crop editing like its Done button (set by the crop editor while it's open).
  const cropFinishRef = useRef<() => void>();
  const editingCropSegment = !invertCutSegments && currentCutSeg?.segId === editingCropSegmentId ? currentCutSeg : undefined;
  // Its zoom only, not the clip: a playhead crossing clips without one leaves the preview as it is.
  const shownCrop = useTimeSelector(timeStore, ({ relevantTime }) => (editingCropSegment ?? (invertCutSegments ? undefined : getPreviewSegment(cutSegments, currentSegIndexSafe, relevantTime, fileDuration)))?.crop);
  const previewCrop = useMemo(() => fitCropToRatio(shownCrop, cropRatio), [cropRatio, shownCrop]);

  const editSegmentCrop = useCallback((index: number) => {
    const segment = cutSegments[index];
    if (segment?.end == null || activeVideoStream?.width == null || activeVideoStream.height == null || invertCutSegments || workingRef.current) return;
    pause();
    // The full-size waveform takes the preview's place, which cropping needs; the small waveform lane can stay.
    if (waveformModePreference === 'big-waveform') setWaveformMode(undefined);
    setCurrentSegIndex(index);
    // Stay where the playhead is when it's in this clip (on a text just added, say); otherwise show the clip's start.
    const time = getRelevantTime();
    if (!(time >= segment.start && time <= segment.end)) seekAbs(segment.start);
    setSelectedOverlayId(undefined);
    setEditingCropSegmentId(segment.segId);
  }, [activeVideoStream, cutSegments, getRelevantTime, invertCutSegments, pause, seekAbs, setCurrentSegIndex, setWaveformMode, waveformModePreference, workingRef]);

  // Add Text while zooming / cropping finishes that first (like Done), so the new text shows and can be edited.
  const addTextOverlayNow = useCallback(() => {
    if (editingCropSegmentId != null) {
      if (cropFinishRef.current != null) cropFinishRef.current();
      else setEditingCropSegmentId(undefined);
    }
    addTextOverlay();
  }, [addTextOverlay, editingCropSegmentId]);

  // Magnify (Beta 7, from the Zoom / Crop bar): a part of the picture enlarged from the playhead for 5 s (to the end of
  // the clip there, at most), selected so it can be placed: a corner (where a counter or the kill feed usually is),
  // twice as big at the other side.
  const addMagnify = useCallback(() => {
    const start = getRelevantTime();
    const clipEnd = currentCutSeg?.end != null && start >= currentCutSeg.start && start < currentCutSeg.end ? currentCutSeg.end : fileDuration;
    const end = Math.min(start + 5, clipEnd ?? start + 5);
    if (!(end - start >= 0.1)) return;
    const overlayId = nanoid();
    setOverlayClips((existing) => [...existing, {
      overlayId,
      type: 'magnify',
      start,
      end,
      source: { x: 0.74, y: 0.04, width: 0.22, height: 0.22 },
      box: { x: 0.04, y: 0.06, width: 0.44, height: 0.44 },
    }]);
    setSelectedOverlayId(overlayId);
  }, [currentCutSeg, fileDuration, getRelevantTime, setOverlayClips]);

  const changeSegmentCrop = useCallback((crop: SegmentCrop) => {
    if (editingCropSegmentId == null || workingRef.current) return;
    const index = cutSegments.findIndex((segment) => segment.segId === editingCropSegmentId);
    if (index === -1 || cutSegments[index]?.end == null) return;
    if (JSON.stringify(getSegmentCrop(cutSegments[index]!)) !== JSON.stringify(crop)) updateSegAtIndex(index, { crop });
  }, [cutSegments, editingCropSegmentId, updateSegAtIndex, workingRef]);

  const changeSegmentSpeed = useCallback((segmentId: string, speed: number) => {
    if (!isSegmentSpeedValid(speed) || workingRef.current) return;
    const index = cutSegments.findIndex((segment) => segment.segId === segmentId);
    if (index === -1 || cutSegments[index]?.end == null) return;
    // The stored speed, not the one played: one from a newer version, out of this one's range, plays at 100% and can
    // still be set to 100%.
    if ((cutSegments[index]!.speed ?? 1) !== speed) updateSegAtIndex(index, { speed });
    // Pin a bar shown by default so dragging back to 100% does not make it vanish mid-edit.
    setSpeedControlsBySegment((existing) => (existing[segmentId] != null ? existing : { ...existing, [segmentId]: true }), { merge: true });
  }, [cutSegments, setSpeedControlsBySegment, updateSegAtIndex, workingRef]);

  const editSegmentSpeed = useCallback((index: number) => {
    const segment = cutSegments[index];
    if (segment?.end == null || invertCutSegments || workingRef.current) return;
    setCurrentSegIndex(index);
    // Advanced mode opens the clip's speed lane with it; the simple editor's band shows once the speed isn't 100%.
    if (!simpleMode) setSpeedControlsBySegment((existing) => (existing[segment.segId] ? existing : { ...existing, [segment.segId]: true }), { merge: true });
    setEditingSpeedSegmentId(segment.segId);
  }, [cutSegments, invertCutSegments, setCurrentSegIndex, setSpeedControlsBySegment, simpleMode, workingRef]);

  /**
   * The speed window's Apply. In the simple editor the band then shows only when the speed isn't 100%, whatever Ctrl+R
   * last did to it (one undo step with the speed); advanced mode keeps its lane open, as a drag does.
   */
  const applySegmentSpeed = useCallback((segmentId: string, speed: number) => {
    if (!simpleMode) {
      changeSegmentSpeed(segmentId, speed);
      return;
    }
    if (!isSegmentSpeedValid(speed) || workingRef.current) return;
    const index = cutSegments.findIndex((segment) => segment.segId === segmentId);
    if (index === -1 || cutSegments[index]?.end == null) return;
    const speedChanged = (cutSegments[index]!.speed ?? 1) !== speed;
    if (speedChanged) updateSegAtIndex(index, { speed });
    setSpeedControlsBySegment((existing) => {
      if (!(segmentId in existing)) return existing;
      return Object.fromEntries(Object.entries(existing).filter(([id]) => id !== segmentId));
    }, { merge: speedChanged });
  }, [changeSegmentSpeed, cutSegments, setSpeedControlsBySegment, simpleMode, updateSegAtIndex, workingRef]);

  /** Like deleting a retime in Resolve: back to 100%, and the bar returns to its default (hidden). One undo step. */
  const removeSegmentSpeed = useCallback((segmentId: string) => {
    if (workingRef.current) return;
    const index = cutSegments.findIndex((segment) => segment.segId === segmentId);
    if (index === -1) return;
    const speedChanged = (cutSegments[index]!.speed ?? 1) !== 1;
    if (speedChanged) updateSegAtIndex(index, { speed: 1 });
    // Dropping the pin (rather than storing "hidden") lets an undo of the speed bring the bar back.
    setSpeedControlsBySegment((existing) => {
      if (!(segmentId in existing)) return existing;
      return Object.fromEntries(Object.entries(existing).filter(([id]) => id !== segmentId));
    }, { merge: speedChanged });
  }, [cutSegments, setSpeedControlsBySegment, updateSegAtIndex, workingRef]);

  const toggleSpeedControlsForSegment = useCallback((segmentId: string) => {
    const segment = cutSegments.find((candidate) => candidate.segId === segmentId);
    if (segment?.end == null || invertCutSegments || workingRef.current) return;
    setSpeedControlsBySegment((existing) => ({ ...existing, [segmentId]: !speedControlsSegmentIds.has(segmentId) }));
  }, [cutSegments, invertCutSegments, setSpeedControlsBySegment, speedControlsSegmentIds, workingRef]);

  /** A clip's own volume, from its popover on the audio track. One slider drag is one undo step. */
  const changeSegmentVolume = useCallback((segmentId: string, { audioGainDb: requestedDb, audioMuted: requestedMuted }: ClipVolumeChange, dragId: number | undefined) => {
    if (workingRef.current || invertCutSegments) return;
    const index = cutSegments.findIndex((segment) => segment.segId === segmentId);
    const segment = cutSegments[index];
    if (segment?.end == null) return;
    const audioGainDb = sanitizeClipGainDb(requestedDb);
    const audioMuted = requestedMuted ? true : undefined;
    if (sanitizeClipGainDb(segment.audioGainDb) === audioGainDb && (segment.audioMuted === true) === requestedMuted) return;
    updateSegAtIndex(index, { audioGainDb, audioMuted }, dragId != null ? { coalesceKey: `clip-volume:${segmentId}:${dragId}` } : undefined);
  }, [cutSegments, invertCutSegments, updateSegAtIndex, workingRef]);

  // Opened at the point right-clicked on the timeline, or at the clip's card in the Clips panel.
  const [clipVolumeEditor, setClipVolumeEditor] = useState<{ segId: string, anchor: HTMLElement | { x: number, y: number } }>();
  const editClipVolume = useCallback((index: number, anchor: HTMLElement | { x: number, y: number }) => {
    const segment = cutSegments[index];
    if (segment?.end == null || invertCutSegments || workingRef.current) return;
    setCurrentSegIndex(index);
    setClipVolumeEditor({ segId: segment.segId, anchor });
  }, [cutSegments, invertCutSegments, setCurrentSegIndex, workingRef]);
  // When its opener (the volume badge) is gone on closing: the clip's card if the panel shows, else the track's speaker.
  const clipVolumeFallbackFocus = useCallback(() => {
    const segId = clipVolumeEditor?.segId;
    const card = segId != null ? document.querySelector<HTMLElement>(`[data-clip-card="${CSS.escape(segId)}"] button`) : null;
    return card ?? document.querySelector<HTMLElement>('[data-track-volume]');
  }, [clipVolumeEditor?.segId]);
  const clipVolumeEditorIndex = clipVolumeEditor != null ? cutSegments.findIndex((segment) => segment.segId === clipVolumeEditor.segId) : -1;
  const clipVolumeEditorSegment = cutSegments[clipVolumeEditorIndex];
  const closeClipVolumeEditor = useCallback(() => setClipVolumeEditor(undefined), []);
  const onClipVolumeChange = useCallback((volume: ClipVolumeChange, dragId: number | undefined) => {
    if (clipVolumeEditor != null) changeSegmentVolume(clipVolumeEditor.segId, volume, dragId);
  }, [changeSegmentVolume, clipVolumeEditor]);

  // Sounds added under the video (Beta 7): where each exported clip sits in the finished video, which they play along.
  const exportedClipTimes = useMemo(() => {
    if (invertCutSegments) return [];
    // The untouched recording isn't on the export's list of clips (it's exported whole): here it's the one clip.
    const whole = isInitialSegment(cutSegments) ? cutSegments[0] : undefined;
    if (segmentsOrInverse.selected.length === 0 && whole != null) return getExportedClipTimes([whole]);
    return getExportedClipTimes(segmentsOrInverse.selected.map((segment) => ({ ...segment, segId: cutSegments[segment.originalIndex]?.segId ?? String(segment.originalIndex) })));
  }, [cutSegments, invertCutSegments, segmentsOrInverse.selected]);
  /** Changes an added sound (`null` removes it). */
  const changeAddedSound = useCallback((soundId: string, patch: Partial<AddedSound> | null, options?: UndoableSetOptions) => {
    setSounds((current) => ({
      ...current,
      added: patch == null ? current.added.filter((sound) => sound.soundId !== soundId) : current.added.map((sound) => (sound.soundId === soundId ? { ...sound, ...patch } : sound)),
    }), options);
  }, [setSounds]);
  /** The quiet stretches of the recording's sound (`soundId` undefined) or of an added one. */
  const changeQuietStretches = useCallback((soundId: string | undefined, update: (quiet: QuietStretch[]) => QuietStretch[], options?: UndoableSetOptions) => {
    setSounds((current) => (soundId == null
      ? { ...current, recordingQuiet: update(current.recordingQuiet) }
      : { ...current, added: current.added.map((sound) => (sound.soundId === soundId ? { ...sound, quiet: update(sound.quiet ?? []) } : sound)) }), options);
  }, [setSounds]);
  // "Add its sound": its own lane, from the playhead on (in the finished video), the whole file.
  const addSound = useCallback(async (path: string) => {
    const meta = await readFileFfprobeMeta(path);
    const duration = Number(meta.format.duration);
    const [readableSound] = getReadableSounds(meta.streams);
    if (!(duration > 0) || readableSound == null) throw new UserFacingError(i18n.t('This file has no sound to add.'));
    // Which one is only said when the file also has a sound that can't be used.
    const hasSpareSound = meta.streams.some((stream) => isSpareSound(stream, meta.streams));
    const at = getOutputTimeAt(exportedClipTimes, getRelevantTime(), currentCutSeg?.segId) ?? 0;
    setSounds((current) => ({ ...current, added: [...current.added, { soundId: nanoid(), path, ...(hasSpareSound ? { streamIndex: readableSound.index } : {}), at, start: 0, end: duration, duration }] }));
  }, [currentCutSeg?.segId, exportedClipTimes, getRelevantTime, setSounds]);
  // The volume popover of an added sound or of a quiet stretch (the recording's when `soundId` is undefined).
  const [soundVolumeEditor, setSoundVolumeEditor] = useState<{ soundId: string | undefined, stretchAt?: number | undefined, anchor: { x: number, y: number } }>();
  const closeSoundVolumeEditor = useCallback(() => setSoundVolumeEditor(undefined), []);
  const editSoundVolume = useCallback((soundId: string, anchor: { x: number, y: number }) => setSoundVolumeEditor({ soundId, anchor }), []);
  // A drag across the recording's sound mutes that stretch; its button sets how quiet.
  const addRecordingQuietStretch = useCallback((ranges: { start: number, end: number }[]) => changeQuietStretches(undefined, (quiet) => ranges.reduce((all, { start, end }) => addQuietStretch(all, { start, end, muted: true }), quiet)), [changeQuietStretches]);
  const editRecordingQuiet = useCallback((stretchAt: number, anchor: { x: number, y: number }) => setSoundVolumeEditor({ soundId: undefined, stretchAt, anchor }), []);
  // The same on an added sound, where a plain drag slides it: "Mute a part" in its volume popover (or Alt + drag) marks one.
  const [markingSoundId, setMarkingSoundId] = useState<string>();
  const endSoundMarking = useCallback(() => setMarkingSoundId(undefined), []);
  const addSoundQuietStretch = useCallback((soundId: string, start: number, end: number) => changeQuietStretches(soundId, (quiet) => addQuietStretch(quiet, { start, end, muted: true })), [changeQuietStretches]);
  const editSoundQuiet = useCallback((soundId: string, stretchAt: number, anchor: { x: number, y: number }) => setSoundVolumeEditor({ soundId, stretchAt, anchor }), []);
  const soundVolumeEditorSound = soundVolumeEditor?.soundId != null ? sounds.added.find((sound) => sound.soundId === soundVolumeEditor.soundId) : undefined;
  const soundVolumeEditorStretch = soundVolumeEditor != null && soundVolumeEditor.stretchAt != null
    ? (soundVolumeEditor.soundId == null ? sounds.recordingQuiet : soundVolumeEditorSound?.quiet ?? []).find((stretch) => soundVolumeEditor.stretchAt! >= stretch.start && soundVolumeEditor.stretchAt! < stretch.end)
    : undefined;
  const onSoundVolumeChange = useCallback(({ audioGainDb, audioMuted }: ClipVolumeChange, dragId: number | undefined) => {
    if (soundVolumeEditor == null) return;
    const options = dragId != null ? { coalesceKey: `sound-volume:${dragId}` } : undefined;
    const { soundId, stretchAt } = soundVolumeEditor;
    if (stretchAt != null) {
      // Back to 100%: it plays as recorded, so the stretch goes.
      const unchanged = !audioMuted && (audioGainDb == null || Math.abs(audioGainDb) < 0.05);
      changeQuietStretches(soundId, (quiet) => (unchanged
        ? removeQuietStretchAt(quiet, stretchAt)
        : quiet.map((stretch) => (stretchAt >= stretch.start && stretchAt < stretch.end ? { start: stretch.start, end: stretch.end, ...(audioMuted ? { muted: true } : {}), ...(audioGainDb != null ? { gainDb: audioGainDb } : {}) } : stretch))), options);
      return;
    }
    if (soundId != null) changeAddedSound(soundId, { gainDb: audioGainDb, muted: audioMuted ? true : undefined }, options);
  }, [changeAddedSound, changeQuietStretches, soundVolumeEditor]);

  /**
   * After an export: the added sounds and the recording's quiet stretches go into the files written, a file per clip
   * with its clip's stretch of the finished video, a joined one with all of it.
   */
  const exportSounds = useMemo(() => getExportSounds(sounds, invertCutSegments), [invertCutSegments, sounds]);
  const hasExportSounds = hasSoundsToExport(exportSounds);
  /** The clips an export writes, in the finished video's time: the whole recording when no clip was made. */
  const getExportSoundClips = useCallback((segments: readonly SegmentToExport[]) => getExportedClipTimes(segments.length > 0
    ? segments.map((segment, index) => ({ ...segment, segId: String(index) }))
    : [{ segId: '0', start: 0, end: fileDuration }]), [fileDuration]);
  /** The clips' files, measured for the sounds: read before a join deletes them. Nothing to read without sounds. */
  const readExportClipFiles = useCallback(async (segments: readonly SegmentToExport[], files: readonly Pick<ExportedFile, 'path' | 'startsEarlyBy'>[]) => {
    const clips = getExportSoundClips(segments);
    if (!hasExportSounds || files.length !== clips.length) return undefined;
    return readClipFileTimes(files.map(({ path, startsEarlyBy }, index) => ({ path, startsEarlyBy, clipLength: (clips[index]!.outEnd - clips[index]!.outStart) / outputPlaybackRate })));
  }, [getExportSoundClips, hasExportSounds, outputPlaybackRate]);
  /** Which clips' files get a sound put in or a part muted, as far as is known before they're made. */
  const getClipsWithSounds = useCallback((segments: readonly SegmentToExport[]) => {
    if (!hasExportSounds) return [];
    const clips = getExportSoundClips(segments);
    // A copied clip brings along what's before it, back to a keyframe: seconds at most.
    const lead = 20;
    const files = clips.map(({ outStart, outEnd }) => ({ duration: ((outEnd - outStart) / outputPlaybackRate) + lead, clipStart: lead }));
    return getExportFileSounds({ clips, sounds: exportSounds.added, files, playbackRate: outputPlaybackRate }).perClip.map((file) => changesSound({ ...file, recordingQuiet: exportSounds.recordingQuiet }));
  }, [exportSounds, getExportSoundClips, hasExportSounds, outputPlaybackRate]);
  /** Resolves with the new size of each file the sounds were put into, and whether some are missing from the export. */
  const putExportSounds = useCallback(async ({ segments, files, clipFiles, joinsClipFiles = true, merged, waiting, signal, warnings, maxBytes }: {
    segments: readonly SegmentToExport[],
    /** One per clip, in the same order (left out when they aren't). */
    files: readonly { path: string, created: boolean }[],
    /** The clips' files as they really are (`readExportClipFiles`), for cuts that don't start with the clip. */
    clipFiles?: Promise<readonly ClipFileTime[] | undefined> | undefined,
    /** Whether the joined file is made of those files (not from the recording again, as Fit a file size does). */
    joinsClipFiles?: boolean | undefined,
    merged: { path: string, created: boolean } | undefined,
    /** The written files still without their sounds: empty afterwards, or on Cancel the ones it didn't get to. */
    waiting: Set<string>,
    signal: AbortSignal,
    warnings: Set<string>,
    /** Fit a file size: what each file may weigh. */
    maxBytes?: number | undefined,
  }) => {
    const sizes = new Map<string, number>();
    if (!hasExportSounds) return { sizes, incomplete: false };
    try {
      const clips = getExportSoundClips(segments);
      const clipFileTimes = await clipFiles;
      const getPlaced = (fileTimes: typeof clipFileTimes) => getExportFileSounds({ clips, sounds: exportSounds.added, files: fileTimes, playbackRate: outputPlaybackRate });
      const placed = getPlaced(clipFileTimes);
      const perClip = files.length === clips.length ? files.flatMap((file, index) => (file.created && file !== merged ? [{ ...placed.perClip[index]!, path: file.path, maxBytes }] : [])) : [];
      const joined = merged?.created ? [{ ...(joinsClipFiles ? placed : getPlaced(undefined)).joined, path: merged.path, maxBytes }] : [];
      const changed = [...perClip, ...joined].filter((file) => changesSound({ ...file, recordingQuiet: exportSounds.recordingQuiet }));
      waiting.clear();
      changed.forEach(({ path }) => waiting.add(path));
      await putSoundsIntoExports({ files: changed, recordingQuiet: exportSounds.recordingQuiet, preserveMovData, signal, sizes });
      waiting.clear();
      return { sizes, incomplete: false };
    } catch (err) {
      if (signal.aborted) {
        [...sizes.keys()].forEach((path) => waiting.delete(path));
        throw err;
      }
      // Kept, and the result says what's missing.
      waiting.clear();
      console.error('Putting the sounds into the export failed', err);
      warnings.add(i18n.t('The added sound or a quiet stretch is missing from the export.'));
      // The files remade before the one that failed keep their new sizes.
      return { sizes, incomplete: true };
    }
  }, [exportSounds, getExportSoundClips, hasExportSounds, outputPlaybackRate, preserveMovData]);
  /**
   * Fit a file size, for a file that gets no sound of its own (the recording's sound off, or it has none): megabytes to
   * leave for the added sounds that go into it afterwards, so the file still fits.
   */
  const getAddedSoundsRoomMb = useCallback((segments: readonly SegmentToExport[], clipIndex: number | undefined, limitMb: number) => {
    if (!hasExportSounds) return 0;
    const clips = getExportSoundClips(segments);
    const window = clipIndex != null ? clips[clipIndex] : { outStart: 0, outEnd: getExportLength(clips) };
    if (window == null || !exportSounds.added.some((sound) => getAddedSoundFactor(sound) > 0 && getSoundPlacement(sound, window) != null)) return 0;
    const room = ((addedSoundBitrate * (window.outEnd - window.outStart)) / 8 / bytesPerMb) * 1.03;
    // Never more than half: a long clip in a tiny file gets a smaller sound instead (exportSounds.ts).
    return Math.min(room, limitMb / 2);
  }, [exportSounds.added, getExportSoundClips, hasExportSounds]);

  const toggleSegmentSpeedControls = useCallback(() => {
    if (currentCutSeg != null) toggleSpeedControlsForSegment(currentCutSeg.segId);
  }, [currentCutSeg, toggleSpeedControlsForSegment]);

  const previewSegmentSpeed = useTimeSelector(timeStore, ({ relevantTime }) => (invertCutSegments ? 1 : getPreviewSegmentSpeed(cutSegments, currentSegIndexSafe, relevantTime, fileDuration)));
  // Playing, a clip's speed starts on its first frame: the time above follows `timeupdate`, which comes only every
  // ~250 ms (up to 4 s of a 1600% clip), so the frame loop below sets it then. Paused, once the last sped-up clip is
  // gone, or with no new frames shown (an audio-only file, a still stretch), from the time above; applied again as
  // playback stops.
  // Clips out of the recording's order (Beta 7): playing follows the timeline, left to right, jumping to a clip shown
  // out of order and back; the playhead is drawn on that clip meanwhile (getPlayheadSegId).
  const arrangedPieces = useMemo(() => (isDurationValid(fileDuration) ? getArrangedPlaybackPieces(cutSegments, fileDuration, invertCutSegments) : undefined), [cutSegments, fileDuration, invertCutSegments]);
  const arrangedPiecesRef = useRef(arrangedPieces);
  const playPieceRef = useRef<number>();
  const currentSegRef = useRef(currentCutSeg);
  useEffect(() => {
    arrangedPiecesRef.current = arrangedPieces;
    currentSegRef.current = currentCutSeg;
  }, [arrangedPieces, currentCutSeg]);
  // Where the playhead was last put: on a clip, or on the recording's strip (no segId). A moment can be in the timeline
  // twice (a clip shown out of order and the grey spot it left, or a copy), so its time alone doesn't tell.
  const playheadPlaceRef = useRef<PlayheadPlace>();
  // Going from a clip to its copy may change no time and no selection, so this draws the playhead there.
  const [playheadPlaceVersion, setPlayheadPlaceVersion] = useState(0);
  const placePlayhead = useCallback((segId: string | undefined, held?: boolean) => {
    if (arrangedPiecesRef.current != null && playheadPlaceRef.current?.segId !== segId) setPlayheadPlaceVersion((version) => version + 1);
    playheadPlaceRef.current = { segId, selectedId: currentSegRef.current?.segId, held };
    playPieceRef.current = undefined;
  }, []);
  const getPlayheadSegId = useCallback((time = commandedTimeRef.current) => {
    if (arrangedPieces == null) return undefined;
    if (playingRef.current && playPieceRef.current != null) return arrangedPieces[playPieceRef.current]?.segId;
    return getPlayheadClip({ pieces: arrangedPieces, time, place: playheadPlaceRef.current, selectedId: currentCutSeg?.segId });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [arrangedPieces, commandedTimeRef, currentCutSeg?.segId, playheadPlaceVersion, playingRef]);
  const getPlayheadSegIdRef = useRef(getPlayheadSegId);
  useEffect(() => {
    getPlayheadSegIdRef.current = getPlayheadSegId;
  }, [getPlayheadSegId]);
  // A clip dragged to another place takes the playhead that's in it along.
  const arrangeClip = useCallback((segId: string, toIndex: number, copy: boolean) => {
    playheadPlaceRef.current = undefined;
    arrangeSegment(segId, toIndex, copy);
  }, [arrangeSegment]);
  useEffect(() => {
    const video = videoRef.current;
    if (!playing || arrangedPieces == null || video == null || playbackMode != null) {
      playPieceRef.current = undefined;
      return undefined;
    }
    // The piece a time is in: the clip shown out of order that the playhead is on, else the recording's own strip.
    const findPiece = (time: number) => {
      const segId = getPlayheadSegIdRef.current(time);
      const own = segId != null ? arrangedPieces.findIndex((piece) => piece.segId === segId && time >= piece.sourceStart - 0.05 && time < piece.sourceEnd) : -1;
      if (own !== -1) return own;
      const onStrip = arrangedPieces.findIndex((piece) => piece.segId == null && time >= piece.sourceStart - 0.05 && time < piece.sourceEnd);
      return onStrip !== -1 ? onStrip : undefined;
    };
    // Paused later, the playhead stays on the piece that was playing.
    const setPlayPiece = (index: number | undefined) => {
      playPieceRef.current = index;
      if (index != null) playheadPlaceRef.current = { segId: arrangedPieces[index]?.segId, selectedId: currentSegRef.current?.segId };
    };
    playPieceRef.current = undefined;
    setPlayPiece(findPiece(video.currentTime));
    // Our own jump, until frames from there arrive (frames from before it still come in for a moment).
    let jumpingTo: number | undefined;
    let handle = 0;
    const onFrame: VideoFrameRequestCallback = (_now, { mediaTime }) => {
      handle = video.requestVideoFrameCallback(onFrame);
      if (jumpingTo != null) {
        if (playPieceRef.current != null && Math.abs(mediaTime - jumpingTo) > 0.5) return;
        jumpingTo = undefined;
      }
      let index = playPieceRef.current;
      let piece = index != null ? arrangedPieces[index] : undefined;
      // Moved by the user (a click on the timeline): carry on from there.
      if (piece == null || mediaTime < piece.sourceStart - 0.3 || mediaTime > piece.sourceEnd + 0.3) {
        playPieceRef.current = undefined;
        index = findPiece(mediaTime);
        setPlayPiece(index);
        piece = index != null ? arrangedPieces[index] : undefined;
      }
      if (piece == null || index == null || mediaTime < piece.sourceEnd - 0.02) return;
      const next = arrangedPieces[index + 1];
      if (next == null) {
        // The end of the timeline is the end of a clip put there: playing stops, it doesn't run on in the recording.
        if (piece.segId != null && !video.paused) video.pause();
        return;
      }
      setPlayPiece(index + 1);
      if (Math.abs(next.sourceStart - piece.sourceEnd) > 0.05) {
        jumpingTo = next.sourceStart;
        video.currentTime = next.sourceStart;
      }
    };
    handle = video.requestVideoFrameCallback(onFrame);
    return () => {
      video.cancelVideoFrameCallback(handle);
      playPieceRef.current = undefined;
    };
  }, [arrangedPieces, playbackMode, playing, videoRef]);
  // Added sounds play along (Beta 7), with the clip being played: a copied clip is in the finished video twice.
  const getPlayingClip = useCallback(() => {
    const pieces = arrangedPiecesRef.current;
    if (pieces != null && playingRef.current && playPieceRef.current != null) {
      const piece = pieces[playPieceRef.current];
      // On the recording's own strip, a clip shown elsewhere doesn't play at the grey spot it left.
      if (piece != null && piece.segId == null) return { segId: undefined, notClips: new Set(pieces.flatMap(({ segId }) => (segId != null ? [segId] : []))) };
    }
    return { segId: getPlayheadSegId() ?? currentSegRef.current?.segId };
  }, [getPlayheadSegId, playingRef]);
  useAddedSoundsPreview({ sounds: sounds.added, clips: exportedClipTimes, videoRef, playing: playing && playbackMode == null, getPlayingClip });

  const hasSpedClips = !invertCutSegments && cutSegments.some((segment) => getSegmentSpeed(segment) !== 1);
  const lastPreviewFrameRef = useRef<PreviewFrame>();
  useEffect(() => {
    // On every new time, like the frame loop below, and without a render of the editor for it.
    const apply = () => {
      const time = timeStore.getRelevantTime();
      const frameLoopAhead = playing && hasSpedClips && isFrameLoopAhead({ lastFrame: lastPreviewFrameRef.current, time, now: performance.now() });
      if (!frameLoopAhead) setSegmentPreviewSpeed(invertCutSegments ? 1 : getPreviewSegmentSpeed(cutSegments, currentSegIndexSafe, time, fileDuration));
    };
    apply();
    return timeStore.subscribe(apply);
  }, [currentSegIndexSafe, cutSegments, fileDuration, hasSpedClips, invertCutSegments, playing, setSegmentPreviewSpeed, timeStore]);
  useEffect(() => {
    const video = videoRef.current;
    if (!playing || !hasSpedClips || video == null) return undefined;
    let handle = 0;
    const onFrame: VideoFrameRequestCallback = (now, { mediaTime }) => {
      lastPreviewFrameRef.current = { at: now, mediaTime };
      setSegmentPreviewSpeed(getPreviewSegmentSpeed(cutSegments, currentSegIndexSafe, mediaTime, fileDuration));
      handle = video.requestVideoFrameCallback(onFrame);
    };
    handle = video.requestVideoFrameCallback(onFrame);
    return () => {
      video.cancelVideoFrameCallback(handle);
      lastPreviewFrameRef.current = undefined;
    };
  }, [currentSegIndexSafe, cutSegments, fileDuration, hasSpedClips, playing, setSegmentPreviewSpeed, videoRef]);
  useEffect(() => {
    speedControlsHistory.reset({});
    setEditingSpeedSegmentId(undefined);
    setEditingCropSegmentId(undefined);
  }, [filePath, speedControlsHistory]);

  const { projectFileSavePaths, getProjectFileSavePaths, endProjectSession, whenProjectSaved, saveProjectNow, flushProject, hasUnsavedProjectChanges, hasSavedProject, deleteProjectFile } = useSegmentsAutoSave({
    autoSaveProjectFile,
    projectFileLocation,
    filePath,
    projectSession,
    customOutDir,
    fileDuration,
    cutSegments,
    customTagsByFile,
    paramsByStreamId,
    overlayClips,
    cropShape,
    sounds,
  });

  // Old backups, and the edits of recordings gone for 30 days, go to the Recycle Bin while ClipPress is idle (#91): not
  // while it opens a clip or exports, nor while a dialog waits for an answer (such as where a recording went).
  useProjectCleanup({ isBusy: () => workingRef.current || genericDialog != null, deleteProjectFile, recentFiles, customOutDir });
  // The timeline cache on disk is kept within its limits: shortly after starting, and after it grows.
  useEffect(() => schedulePruneTimelineCache(5000), []);
  // "Can't find the recording": opening edits whose recording was moved or renamed (#16).
  const relocateRecording = useRelocateRecording({ showGenericDialog, confirmDialog, customOutDir });

  // Edits found next to the recording or in the export folder (where older versions saved them) move to ClipPress's
  // folder, as do the edits of a recording found in a new place (#16): once autosave has the project everywhere it saves
  // it, the old files go to the Recycle Bin. If that save can't happen, they stay, and the next open tries again.
  const sidecarRetirementRef = useRef<{ sessionId: number, paths: string[] }>();
  useEffect(() => {
    const pending = sidecarRetirementRef.current;
    if (pending == null || projectSession?.id !== pending.sessionId || projectFileSavePaths == null) return;
    sidecarRetirementRef.current = undefined;
    const oldPaths = pending.paths.filter((oldPath) => !projectFileSavePaths.some((savePath) => isSameProjectPath(savePath, oldPath, isWindows || isMac)));
    // Autosave off: nothing is saved in ClipPress's folder, so the old files stay where they are.
    if (oldPaths.length === 0 || !autoSaveProjectFile) return;
    (async () => {
      saveProjectNow();
      await whenProjectSaved();
      // Only once this session has the project there: it wrote it (a failed save doesn't count), or loaded it from there.
      if (!projectFileSavePaths.every((savePath) => hasSavedProject(pending.sessionId, savePath))) return;
      for (const oldPath of oldPaths) {
        // eslint-disable-next-line no-await-in-loop
        await trashFile(oldPath);
        logProjectFiles('info', `Moved an old copy of the edits to the Recycle Bin, now kept in ${projectFileSavePaths.join(' and ')}: ${oldPath}`);
      }
    })().catch((err) => console.warn('Could not move an old project file to the Recycle Bin', err));
  }, [autoSaveProjectFile, hasSavedProject, projectFileSavePaths, projectSession, saveProjectNow, whenProjectSaved]);

  const isExportCancellable = working?.abortController != null;
  // The window (and with it the app, and a downloaded update's installation) only closes once
  // the project is saved, or the user has chosen to close without saving.
  useEffect(() => setCloseRequestHandlers({
    onCloseRequest: async () => {
      const decision = await saveBeforeClose({
        flush: flushProject,
        slowAfterMs: 2000,
        showSaving: showSavingBeforeClose,
        showFailed: askAfterFailedSaveBeforeClose,
      });
      // An export under way is cancelled first, which deletes its unfinished files; otherwise they'd stay beside the recording.
      if (decision !== 'cancel' && isExportCancellable) {
        abortWorking();
        const giveUpAt = Date.now() + 2000;
        // eslint-disable-next-line no-await-in-loop
        while (workingRef.current && Date.now() < giveUpAt) await new Promise((resolve) => { setTimeout(resolve, 20); });
      }
      return decision;
    },
    onSaveNow: saveProjectNow,
    hasUnsavedChanges: hasUnsavedProjectChanges,
  }), [abortWorking, flushProject, hasUnsavedProjectChanges, isExportCancellable, saveProjectNow, workingRef]);

  const {
    nonCopiedExtraStreams,
    exportExtraStreams,
    mainCopiedThumbnailStreams,
    numStreamsToCopy,
    toggleStripVideo,
    toggleStripAudio,
    toggleStripSubtitle,
    toggleStripThumbnail,
    toggleStripAll,
    copyStreamIdsByFile,
    setCopyStreamIdsByFile,
    copyFileStreams,
    mainCopiedStreams,
    setCopyStreamIdsForPath,
    toggleCopyStreamId,
    isCopyingStreamId,
    toggleCopyStreamIds,
    changeEnabledStreamsFilter,
    applyEnabledStreamsFilter,
    toggleCopyAllStreamsForPath,
  } = useStreamsMeta({
    mainStreams,
    externalFilesMeta,
    filePath,
    autoExportExtraStreams,
    showGenericDialog,
  });

  // Added files' sounds kept for the export: Fit a file size mixes them in (getMixedAudioTracks), each file its own input.
  const sizeLimitedAddedAudio = useMemo(() => {
    const files = Object.entries(externalFilesMeta)
      .map(([path, { streams }]) => ({ path, streams: getReadableSounds(streams).filter((stream) => isCopyingStreamId(path, stream.index)) }))
      .filter(({ streams }) => streams.length > 0);
    return { files: files.map(({ path }) => path), tracks: files.flatMap(({ path, streams }, file) => streams.map((stream) => ({ path, file, stream }))) };
  }, [externalFilesMeta, isCopyingStreamId]);
  // Fit a file size always takes the recording's picture (its toggle is locked on there, even if Original quality left
  // it out); its sound, or with that left out an added file's.
  const sizeLimitedStreams = useMemo(() => {
    const picked = pickSizeLimitedStreams(mainCopiedStreams);
    return {
      videoStream: picked.videoStream ?? getRealVideoStreams(mainStreams)[0],
      audioStream: picked.audioStream ?? sizeLimitedAddedAudio.tracks[0]?.stream,
    };
  }, [mainCopiedStreams, mainStreams, sizeLimitedAddedAudio]);
  // The export options' Tracks: every picture and sound, the recording's first, then each added file's, kept or not.
  const exportTracks = useMemo(() => {
    if (filePath == null) return [];
    const files = [
      { path: filePath, streams: mainStreams, added: false },
      ...Object.entries(externalFilesMeta).map(([path, { streams }]) => ({ path, streams, added: true })),
    ];
    return files.flatMap(({ path, streams, added }) => {
      const pictures = getRealVideoStreams(streams);
      // A sound that's left out by default (isSpareSound) is advanced mode's to offer: here once it's kept.
      const soundStreams = streams.filter((stream) => stream.codec_type === 'audio' && (!simpleMode || !isSpareSound(stream, streams) || isCopyingStreamId(path, stream.index)));
      const name = (kind: 'video' | 'audio', number: number | undefined) => {
        if (kind === 'video') return added ? t('Added picture') : (number != null ? t('Picture {{number}}', { number }) : t('Picture'));
        return added ? t('Added sound') : (number != null ? t('Sound {{number}}', { number }) : t('Sound'));
      };
      return [...pictures, ...soundStreams].map((stream) => {
        const kind = stream.codec_type === 'video' ? 'video' as const : 'audio' as const;
        const sameKind = kind === 'video' ? pictures : soundStreams;
        return {
          key: `${path}:${stream.index}`,
          kind,
          label: name(kind, sameKind.length > 1 ? sameKind.indexOf(stream) + 1 : undefined),
          // An added file's tracks say which file on hover.
          title: added ? basename(path) : undefined,
          added,
          kept: isCopyingStreamId(path, stream.index),
          toggle: () => toggleCopyStreamId(path, stream.index),
        };
      });
    });
  }, [externalFilesMeta, filePath, isCopyingStreamId, mainStreams, simpleMode, t, toggleCopyStreamId]);
  // Text, a speed change or a zoom is drawn on the picture, so an export with any of them always keeps it: the simple
  // editor's Tracks chip is locked on, and a picture left out before is put back (advanced mode keeps its own choice).
  const exportNeedsPicture = hasOverlayClips || hasSegmentSpeedChanges || hasSegmentCropChanges;
  // Game and mic on separate tracks (an OBS recording): a Discord export mixes them into its one track, each at its
  // track volume, so the mic is never left out.
  const sizeLimitedAudioTracks = useMemo(() => getReadableSounds(mainCopiedStreams), [mainCopiedStreams]);
  /** Every kept sound, the recording's then the added files', each at its track's volume (and the clip's, given one). */
  const getKeptAudioTracks = useCallback((clip?: ClipVolume): MixedAudioTrack[] => {
    const gain = (path: string | undefined, index: number) => {
      const trackGainDb = path != null ? paramsByStreamId.get(path)?.get(index)?.audioGainDb : undefined;
      return clip != null ? combineAudioGain(trackGainDb, clip) : trackGainDb;
    };
    return [
      ...sizeLimitedAudioTracks.map((stream) => ({ index: stream.index, gainDb: gain(filePath, stream.index), mono: stream.channels === 1 })),
      ...sizeLimitedAddedAudio.tracks.map(({ path, file, stream }) => ({ index: stream.index, gainDb: gain(path, stream.index), added: file, mono: stream.channels === 1 })),
    ];
  }, [filePath, paramsByStreamId, sizeLimitedAddedAudio, sizeLimitedAudioTracks]);
  const getMixedAudioTracks = useCallback((clip?: ClipVolume) => {
    const tracks = getKeptAudioTracks(clip);
    return isAudioMix(tracks) ? tracks : undefined;
  }, [getKeptAudioTracks]);
  // The simple editor with every picture left out exports a sound file, whatever the quality (owner, 2026-11-07).
  const keepsNoPicture = getRealVideoStreams(mainCopiedStreams).length === 0
    && !Object.entries(externalFilesMeta).some(([path, { streams }]) => getRealVideoStreams(streams).some((stream) => isCopyingStreamId(path, stream.index)));
  const soundOnlyExport = simpleMode && keepsNoPicture && (sizeLimitedAudioTracks.length > 0 || sizeLimitedAddedAudio.tracks.length > 0);
  const sizeLimitedSourceFps = useMemo(
    () => (sizeLimitedStreams.videoStream != null
      ? getStreamFps(sizeLimitedStreams.videoStream)
      : undefined),
    [sizeLimitedStreams.videoStream],
  );
  const sizeLimitedAudioGainDb = useMemo(() => {
    if (filePath == null || sizeLimitedStreams.audioStream == null) return undefined;
    return paramsByStreamId
      .get(filePath)
      ?.get(sizeLimitedStreams.audioStream.index)?.audioGainDb;
  }, [filePath, paramsByStreamId, sizeLimitedStreams.audioStream]);

  const onDurationChange = useCallback<ReactEventHandler<HTMLVideoElement>>(
    (e) => {
      // Some files report duration infinity first, then proper duration later
      // Sometimes after seeking to end of file, duration might change
      const { duration: durationNew } = e.currentTarget;
      console.log('onDurationChange', durationNew);
      if (isDurationValid(durationNew)) {
        setFileDuration(durationNew);
        maybeCreateFullLengthSegment(durationNew);
      }
    },
    [maybeCreateFullLengthSegment],
  );

  // The clip Split cuts: with clips out of order, the one the playhead is drawn on (a copy holds the same moment).
  const findSplitIndex = useCallback((time: number) => {
    const atCursor = findSegmentsAtCursor(time);
    if (arrangedPieces == null) return atCursor[0];
    const segId = getPlayheadSegId(time);
    return atCursor.find((index) => (segId != null ? cutSegments[index]?.segId === segId : !arrangedPieces.some((piece) => piece.segId === cutSegments[index]?.segId)));
  }, [arrangedPieces, cutSegments, findSegmentsAtCursor, getPlayheadSegId]);
  // The Split button: the playhead has to be inside a clip, not on its edge, where splitting does nothing.
  const canSplitAt = useCallback((time: number) => {
    const segment = cutSegments[findSplitIndex(time) ?? -1];
    return segment?.end != null && time > segment.start && time < segment.end;
  }, [cutSegments, findSplitIndex]);
  const splitAtPlayhead = useCallback(() => splitCurrentSegment(findSplitIndex), [findSplitIndex, splitCurrentSegment]);

  // Simple mode renames a clip in place in the Clips panel, as its pencil does, opening the panel if it's hidden.
  const labelCurrentSegment = useCallback(() => {
    const segment = cutSegments[currentSegIndexSafe];
    if (simpleMode && !invertCutSegments && segment != null) {
      setShowRightBar(true);
      setRenamingSegId(segment.segId);
      return;
    }
    labelSegment(currentSegIndexSafe);
  }, [currentSegIndexSafe, cutSegments, invertCutSegments, labelSegment, simpleMode]);

  const seekRelPercent = useCallback(
    (val: number) => {
      if (!isDurationValid(zoomedDuration)) return;
      seekRel(val * zoomedDuration);
    },
    [seekRel, zoomedDuration],
  );

  const shortStep = useCallback(
    (direction: number) => {
      if (!videoRef.current) return;

      // If we don't know fps, just assume 30 (for example if unknown audio file)
      const fps = detectedFps || 30;

      // try to align with frame
      const currentTimeNearestFrameNumber = getFrameCountRaw(
        fps,
        videoRef.current.currentTime,
      );
      invariant(currentTimeNearestFrameNumber != null);
      const nextFrame = currentTimeNearestFrameNumber + direction;
      seekAbs(nextFrame / fps);
    },
    [detectedFps, seekAbs, videoRef],
  );

  const jumpSegStart = useCallback(
    (index: number) => {
      const seg = cutSegments[index];
      if (seg == null) return;
      placePlayhead(seg.segId);
      seekAbs(seg.start);
    },
    [cutSegments, placePlayhead, seekAbs],
  );
  const jumpSegEnd = useCallback(
    (index: number) => {
      const seg = cutSegments[index];
      if (seg?.end == null) return;
      placePlayhead(seg.segId);
      seekAbs(seg.end);
    },
    [cutSegments, placePlayhead, seekAbs],
  );
  const jumpCutStart = useCallback(
    () => jumpSegStart(currentSegIndexSafe),
    [currentSegIndexSafe, jumpSegStart],
  );
  const jumpCutEnd = useCallback(
    () => jumpSegEnd(currentSegIndexSafe),
    [currentSegIndexSafe, jumpSegEnd],
  );
  const jumpTimelineStart = useCallback(() => seekAbs(0), [seekAbs]);
  const jumpTimelineEnd = useCallback(
    () => seekAbs(fileDuration),
    [fileDuration, seekAbs],
  );

  // const getSafeCutTime = useCallback((cutTime, next) => ffmpeg.getSafeCutTime(neighbouringFrames, cutTime, next), [neighbouringFrames]);

  const outputDir = getOutDir(customOutDir, filePath);

  const increaseRotation = useCallback(() => {
    setRotation((r) => (r + 90) % 450);
    setHideCompatPlayer(false);
    // Matroska is known not to work, so we warn user. See https://github.com/mifi/lossless-cut/discussions/661
    const supportsRotation = !isMatroska(fileFormat);
    if (!supportsRotation) {
      showNotification({
        text: i18n.t(
          'Lossless rotation might not work with this file format. You may try changing to MP4',
        ),
      });
    }
  }, [fileFormat, showNotification]);

  const { ensureWritableOutDir, ensureAccessToSourceDir } = useDirectoryAccess({
    setCustomOutDir,
  });

  const toggleCaptureFormat = useCallback(
    () => setCaptureFormat((f) => {
      const captureFormats: CaptureFormat[] = ['jpeg', 'png', 'webp'];
      let index = captureFormats.indexOf(f);
      if (index === -1) index = 0;
      index += 1;
      if (index >= captureFormats.length) index = 0;
      const newCaptureFormat = captureFormats[index];
      invariant(newCaptureFormat != null);
      return newCaptureFormat;
    }),
    [setCaptureFormat],
  );

  const toggleKeyframeCut = useCallback(
    (showMessage?: boolean) => setKeyframeCut((val) => {
      const newVal = !val;
      if (showMessage) {
        if (newVal) {
          showNotification({
            title: i18n.t('Keyframe cut enabled'),
            text: i18n.t(
              'Will now cut at the nearest keyframe before the desired start cutpoint. This is recommended for most files.',
            ),
          });
        } else {
          showNotification({
            title: i18n.t('Keyframe cut disabled'),
            text: i18n.t(
              'Will now cut at the exact position, but may leave an empty portion at the beginning of the file. You may have to set the cutpoint a few frames before the next keyframe to achieve a precise cut',
            ),
            timer: 7000,
          });
        }
      }
      return newVal;
    }),
    [showNotification, setKeyframeCut],
  );

  const toggleSimpleMode = useCallback(
    () => setSimpleMode((v) => !v),
    [setSimpleMode],
  );

  const canMergeClips = segmentsOrInverse.selected.length >= 2;
  const effectiveExportMode = useMemo(() => {
    if (segmentsToChaptersOnly) return 'segments_to_chapters';
    // With one clip there's nothing to join: it's one file (the saved choice is kept for when there are more clips).
    if (!canMergeClips) return 'separate';
    if (autoMerge && autoDeleteMergedSegments) return 'merge';
    if (autoMerge) return 'merge+separate';
    return 'separate';
  }, [autoDeleteMergedSegments, autoMerge, canMergeClips, segmentsToChaptersOnly]);

  const changeOutDir = useCallback(async () => {
    const newOutDir = await askForOutDir(outputDir);
    if (newOutDir) setCustomOutDir(newOutDir);
  }, [outputDir, setCustomOutDir]);

  const ensureWritableOutDirWithFilePath = useCallback(
    async ({ outDir }: { outDir: string | undefined }) => ensureWritableOutDir({ inputPath: filePath, outDir }),
    [ensureWritableOutDir, filePath],
  );

  const changeProjectFileLocation = useCallback(async (location: ProjectFileLocation) => {
    // The place outside ClipPress's folder is the last one saved to ("Both" saves there second).
    const path = getProjectFileSavePaths(location)?.at(-1);
    // Next to a recording (path is undefined with no file open), the folder may need permission first.
    if (path != null && location !== 'app') {
      try {
        await ensureAccessToSourceDir(path);
      } catch (err) {
        if (err instanceof DirectoryAccessDeclinedError) return;
        console.error(err);
      }
    }
    setProjectFileLocation(location);
  }, [
    ensureAccessToSourceDir,
    getProjectFileSavePaths,
    setProjectFileLocation,
  ]);

  const userSettingsContext = useMemo<UserSettingsContextType>(() => {
    const { settings, ...rest } = allUserSettings;

    return {
      ...settings,
      ...rest,
      toggleCaptureFormat,
      changeOutDir,
      toggleKeyframeCut,
      toggleExportConfirmEnabled,
      toggleSimpleMode,
      toggleSafeOutputFileName,
      effectiveExportMode,
      ensureWritableOutDirWithFilePath,
    };
  }, [
    allUserSettings,
    changeOutDir,
    effectiveExportMode,
    ensureWritableOutDirWithFilePath,
    toggleCaptureFormat,
    toggleExportConfirmEnabled,
    toggleKeyframeCut,
    toggleSafeOutputFileName,
    toggleSimpleMode,
  ]);

  // A boolean, not the segments: the context (read by every clip and list row) shouldn't change on every edit.
  const onlyInitialSegment = isInitialSegment(cutSegments);
  const segColorsContext = useMemo<SegColorsContextType>(
    () => ({
      getSegColor: (seg: SegmentColorIndex | undefined) => {
        const color = getSegColor(seg);
        return preferStrongColors
          ? color
          : color.desaturate(0.25);
      },
      nextSegColorIndex: onlyInitialSegment
        ? segColorCounter
        : segColorCounter + 1,
    }),
    [onlyInitialSegment, preferStrongColors, segColorCounter],
  );

  const onActiveSubtitleChange = useCallback(
    async (index?: number) => {
      if (index == null) {
        setActiveSubtitleStreamIndex(undefined);
        return;
      }
      if (subtitlesByStreamId[index]) {
        // Already loaded
        setActiveSubtitleStreamIndex(index);
        return;
      }
      const subtitleStream = index != null && subtitleStreams.find((s) => s.index === index);
      if (!subtitleStream || workingRef.current) return;

      setWorking({ text: i18n.t('Loading subtitle') });
      try {
        await withErrorHandling(
          async () => {
            invariant(filePath != null);
            await loadSubtitle({ filePath, index, subtitleStream });
            setActiveSubtitleStreamIndex(index);
          },
          i18n.t('Failed to load subtitles from track {{index}}', { index }),
        );
      } finally {
        setWorking(undefined);
      }
    },
    [
      subtitlesByStreamId,
      subtitleStreams,
      workingRef,
      setWorking,
      withErrorHandling,
      filePath,
      loadSubtitle,
    ],
  );

  const onActiveVideoStreamChange = useCallback(
    (videoStreamIndex?: number) => {
      invariant(videoRef.current);
      setHideCompatPlayer(false);
      enableVideoTrack(videoRef.current, videoStreamIndex);
      setActiveVideoStreamIndex(videoStreamIndex);
    },
    [videoRef],
  );

  const onActiveAudioStreamsChange = useCallback(
    (audioStreamIndexes: Set<number>) => {
      invariant(videoRef.current);
      setHideCompatPlayer(false);
      enableAudioTrack(videoRef.current, [...audioStreamIndexes][0]);
      setActiveAudioStreamIndexes(audioStreamIndexes);
    },
    [videoRef],
  );

  const allFilesMeta = useMemo(
    () => ({
      ...externalFilesMeta,
      ...(filePath && mainFileMeta != null
        ? { [filePath]: mainFileMeta.ffprobeMeta }
        : {}),
    }),
    [externalFilesMeta, filePath, mainFileMeta],
  );

  // total number of streams for ALL files
  const numStreamsTotal = Object.values(allFilesMeta).flatMap(
    ({ streams }) => streams,
  ).length;
  const hasAdditionalVideoStreamsForTextExport = useMemo(() => {
    if (filePath == null || activeVideoStream == null) return false;
    return copyFileStreams.some(({ path, streamIds }) => streamIds.some((streamId) => {
      const stream = allFilesMeta[path]?.streams.find(
        (stream2) => stream2.index === streamId,
      );
      return (
        stream?.codec_type === 'video'
          && !(path === filePath && streamId === activeVideoStream.index)
      );
    }));
  }, [activeVideoStream, allFilesMeta, copyFileStreams, filePath]);

  const hasAudio = !!mainAudioStream;
  const hasVideo = !!mainVideoStream;

  const forceBigWaveform = !hasVideo && hasAudio;

  const toggleWaveformMode = useCallback(() => {
    if (forceBigWaveform) return;

    // eslint-disable-next-line unicorn/prefer-switch
    if (waveformModePreference === 'waveform') {
      setWaveformMode('big-waveform');
    } else if (waveformModePreference === 'big-waveform') {
      setWaveformMode(undefined);
    } else {
      showNotification({
        text: i18n.t(
          'Mini-waveform has been enabled. Click again to enable full-screen waveform',
        ),
      });
      setWaveformMode('waveform');
    }
  }, [
    forceBigWaveform,
    setWaveformMode,
    showNotification,
    waveformModePreference,
  ]);

  const waveformMode = forceBigWaveform
    ? 'big-waveform'
    : waveformModePreference;

  const waveformEnabled = hasAudio && waveformMode != null;
  const bigWaveformEnabled = waveformEnabled && waveformMode === 'big-waveform';
  // The clips lane's filmstrip: always in the simple editor; advanced mode can turn it off (Show thumbnails), as it could
  // LosslessCut's thumbnail row, for a huge recording.
  const filmstripShown = hasVideo && (simpleMode || filmstripEnabled);

  // The clips lane shows the recording as a filmstrip (made once per open recording, freed on close).
  const filmstripTimeOffset = useMemo(() => {
    const start = Number.parseFloat(mainFileFormat?.start_time ?? '0');
    return Number.isFinite(start) ? start : 0;
  }, [mainFileFormat?.start_time]);
  // The filmstrip and the waveform start as soon as the file has been read, not once the player has loaded it.
  const probedDuration = useMemo(() => {
    const duration = Number.parseFloat(mainFileFormat?.duration ?? '');
    return isDurationValid(duration) ? duration : undefined;
  }, [mainFileFormat?.duration]);
  const openDuration = probedDuration ?? fileDuration;
  // The timeline has the recording's length from then on too, rather than a placeholder of a second until the player
  // has it: the filmstrip showed that second's frames all along the lane, and made denser frames of it.
  const timelineDuration = isDurationValid(fileDuration) ? fileDuration : (probedDuration ?? fileDurationNonZero);
  // The timeline cache knows a recording by its path, size and modified time (a changed file is made again).
  const timelineCacheKey = useMemo(() => (filePath != null && mainFileMeta != null
    ? getTimelineCacheKey({ path: filePath, size: Number(mainFileMeta.stats.size), mtimeMs: Number(mainFileMeta.stats.mtime), caseInsensitive: isWindows || isMac })
    : undefined), [filePath, mainFileMeta]);
  const filmstripAspect = useMemo(() => (mainVideoStream != null ? getVideoDisplayAspect(mainVideoStream) : undefined), [mainVideoStream]);
  const filmstrip = useFilmstrip({
    filePath,
    duration: openDuration,
    enabled: filmstripShown,
    timeOffset: filmstripTimeOffset,
    cacheKey: timelineCacheKey,
    aspect: filmstripAspect,
    whenReady: whenVideoLoaded,
  });

  // The audio track under the clips: its waveform, made once per open recording.
  const showAudioLane = hasAudio;
  const { store: audioPeaks, done: audioPeaksDone } = useAudioPeaksStore({
    filePath,
    streamIndex: activeAudioStreams[0]?.index ?? mainAudioStream?.index,
    duration: openDuration,
    enabled: showAudioLane,
    cacheKey: timelineCacheKey,
    whenReady: whenVideoLoaded,
  });
  // An export's card shows the clips being made as its progress (Settings > Appearance > Export progress), from what
  // the timeline already made: as many pictures as fit the strip (2.75rem high, ~23rem wide), or for a sound-only
  // file its waveform; joined clips each in their timeline colour.
  const exportStripShown = working?.phase != null && exportProgressStyle !== 'bar';
  const exportStripPeaks = useStoredValueWhile(audioPeaks, exportStripShown && !hasVideo);
  const exportStripFilm = useStoredValueWhile(filmstrip.store, exportStripShown && hasVideo);
  const exportStrip = useMemo<ExportStrip | undefined>(() => {
    if (!exportStripShown) return undefined;
    const clips = segmentsToExport.map((segment) => ({ start: segment.start, end: segment.end, outputDuration: getSegmentOutputDuration(segment, outputPlaybackRate) }));
    const tints = clips.length > 1
      ? getExportClipSpans(clips).map((span, index) => ({ ...span, color: segColorsContext.getSegColor(cutSegments[segmentsToExport[index]!.originalIndex]).hex() }))
      : undefined;
    const sparks = exportProgressStyle === 'pictures-sparks';
    if (hasVideo) {
      const aspect = exportStripFilm?.aspect ?? filmstrip.aspect;
      if (exportStripFilm == null || aspect == null) return undefined;
      const frames = pickExportFrames(exportStripFilm.frames, clips, Math.min(8, Math.max(3, Math.round(23 / (2.75 * aspect)))));
      return frames.length > 0 ? { frames, tints, sparks } : undefined;
    }
    const waveform = exportStripPeaks != null ? pickExportWaveform(exportStripPeaks, clips, 64) : [];
    return waveform.length > 0 ? { waveform, tints, sparks } : undefined;
  }, [cutSegments, exportProgressStyle, exportStripFilm, exportStripPeaks, exportStripShown, filmstrip.aspect, hasVideo, outputPlaybackRate, segColorsContext, segmentsToExport]);

  // While the filmstrip and the waveform of a recording that's opening are made, background work waits (keyframes,
  // FFmpeg's self-check, the encoder check).
  const openWorkPending = filePath != null && isDurationValid(openDuration)
    && ((filmstripShown && !filmstrip.done) || (showAudioLane && !audioPeaksDone));

  // The shelf makes the rest of its thumbnails once the open clip's own filmstrip and waveform are made (every
  // stretch of a long recording), or a while after it opened.
  const openVisualsIn = (filmstrip.done || !filmstripShown) && (audioPeaksDone || !showAudioLane);
  const [openSettled, setOpenSettled] = useState(false);
  useEffect(() => {
    setOpenSettled(false);
    if (filePath == null) return undefined;
    const timer = setTimeout(() => setOpenSettled(true), 20_000);
    return () => clearTimeout(timer);
  }, [filePath]);
  const shelfPrefetch = !working && (filePath == null || openSettled || openVisualsIn);
  // Clip pictures for the clips panel and the start screen's lists, each made once (useThumbnailStore).
  const thumbnailStore = useThumbnailStore();
  const shelf = useShelf({ folder: shelfFolder, order: shelfOrder, exports: shelfExports, caseInsensitive: isWindows || isMac, currentPath: filePath ?? shelfAnchorPath, prefetch: shelfPrefetch, unopenable: unopenableShelfKeys, thumbnailStore });
  const { refresh: refreshShelf, nextClip } = shelf;
  // In advanced mode a loaded batch list has its own next file, which the shortcut opens.
  const offeredNextClip = simpleMode || batchFiles.length === 0 ? nextClip : undefined;
  // The start screen's newest clips from the clips folder, and the recorder folder to offer while none is linked.
  const onStartScreen = filePath == null;
  const clipsFolderClips = useClipsFolder({ folder: clipsFolder, exports: shelfExports, caseInsensitive: isWindows || isMac, active: onStartScreen });
  // Recent leaves out a recording exported and then deleted (RecentFiles), from the same export list.
  const exportedSourceKeys = useMemo(() => new Set(shelfExports.map(({ source }) => shelfPathKey(source, isWindows || isMac))), [shelfExports]);
  const wasExportedSource = useCallback((path: string) => exportedSourceKeys.has(shelfPathKey(path, isWindows || isMac)), [exportedSourceKeys]);
  const forgetRecentFiles = useCallback((paths: string[]) => {
    setRecentFiles((list) => paths.reduce((remaining, path) => removeRecentFile(remaining, path, isWindows || isMac), list));
  }, [setRecentFiles]);
  const recorderFolderOffer = useRecorderFolderOffer({ enabled: onStartScreen && clipsFolder == null && !clipsFolderOfferDismissed, exports: shelfExports, caseInsensitive: isWindows || isMac });
  // The shelf's next clip gets its filmstrip and waveform made in the background once the open one's are (and the
  // shelf's own thumbnails may be made), so Next clip opens it with them showing at once.
  const nextClipPath = nextClip?.path;
  const nextClipCacheKey = nextClip != null ? getTimelineCacheKey({ path: nextClip.path, size: nextClip.size, mtimeMs: nextClip.modifiedAt, caseInsensitive: isWindows || isMac }) : undefined;
  // (Not in advanced mode with its filmstrip turned off: that's for a huge recording.)
  const prefetchNextClip = simpleMode || filmstripEnabled;
  useEffect(() => {
    if (!prefetchNextClip || !shelfPrefetch || nextClipPath == null || nextClipCacheKey == null) return undefined;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      prefetchTimeline({ path: nextClipPath, cacheKey: nextClipCacheKey, signal: controller.signal })
        .catch((err) => console.warn('Could not prepare the next clip', err));
    }, 1000);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [nextClipCacheKey, nextClipPath, prefetchNextClip, shelfPrefetch]);

  const {
    neighbouringKeyFrames,
    findNearestKeyFrameTime,
    keyframeByNumber,
    readAllKeyframes,
  } = useKeyframes({
    // The simple editor doesn't show them: it only needs the ones before the clips, below.
    keyframesEnabled: keyframesEnabled && !simpleMode,
    filePath,
    timeStore,
    videoStream: activeVideoStream,
    detectedFps,
    ffmpegExtractWindow,
    maxKeyframes,
    currentCutSegOrWholeTimeline,
    setWorking,
    setMaxKeyframes,
    handleError,
  });
  const { clipStartKeyframes, findClipStartKeyframe } = useClipStartKeyframes({
    enabled: simpleMode && keyframesEnabled && exportConfirmOpen,
    filePath,
    formatName: mainFileFormat?.format_name,
    videoStream: activeVideoStream,
    clips: segmentsToExport,
  });
  const { waveforms, overviewWaveform, renderOverviewWaveform } = useWaveform({
    filePath,
    formatName: mainFileFormat?.format_name,
    timeStore,
    // The simple editor has no lane for it (it draws its own): only the full-screen one shows there.
    waveformEnabled: simpleMode ? bigWaveformEnabled : waveformEnabled,
    audioStream: activeAudioStreams[0],
    ffmpegExtractWindow,
    fileDuration,
  });

  // For the colour of the advanced editor's keyframe buttons.
  const currentFrame = useTimeSelector(timeStore, ({ commandedTime }) => {
    if (simpleMode) return undefined;
    const frameNum = getFrameCount(commandedTime);
    if (frameNum == null) return undefined;
    return keyframeByNumber[frameNum];
  });

  const generateOverviewWaveform = useCallback(async () => {
    if (working) return;
    try {
      setWorking({
        text: t(
          'Generating full overview waveform, this may take a few minutes.',
        ),
      });
      await renderOverviewWaveform();
    } finally {
      setWorking();
    }
  }, [renderOverviewWaveform, setWorking, t, working]);

  // Keyframe lines only matter for lossless cuts, an advanced-mode concern (#59).
  const shouldShowKeyframes = !simpleMode && keyframesEnabled && hasVideo && calcShouldShowKeyframes(zoomedDuration);
  const shouldShowWaveform = calcShouldShowWaveform(zoomedDuration) || overviewWaveform != null;

  const areWeCutting = useMemo(
    () => segmentsToExport.some(
      ({ start, end }) => isCuttingStart(start) || isCuttingEnd(end, fileDuration),
    ),
    [fileDuration, segmentsToExport],
  );
  const isSizeLimitedExport = exportEncodeMode === 'size_limited';
  // The recording's picture the export can't do without, and why: locked on, on its chip and its row in Tracks. Only
  // that one: Fit a file size takes the first picture kept, so with two kept either can go, and only the last one left
  // (or, with none kept, the one it takes) is locked; text, speed and zoom are drawn on the one playing.
  const lockedPicture = useMemo(() => {
    // The simple editor: never; with every picture left out the export is a sound file.
    if (simpleMode) return undefined;
    if (isSizeLimitedExport) {
      const { videoStream } = sizeLimitedStreams;
      if (videoStream == null || getRealVideoStreams(mainCopiedStreams).length > 1) return undefined;
      return { index: videoStream.index, hint: t('Fit a file size always keeps the picture.') };
    }
    return exportNeedsPicture && activeVideoStream != null ? { index: activeVideoStream.index, hint: t('Text, speed and zoom need the picture.') } : undefined;
  }, [activeVideoStream, exportNeedsPicture, isSizeLimitedExport, mainCopiedStreams, simpleMode, sizeLimitedStreams, t]);
  const needSmartCut = areWeCutting && enableSmartCut;
  const isEncoding = needSmartCut || lossyMode != null;
  const isEncodingUi = isEncoding || isSizeLimitedExport;

  const {
    concatFiles,
    html5ifyDummy,
    cutMultiple,
    cutMultipleWithTextOverlays,
    planTextJoinInOneRun,
    joinWithTextOverlays,
    cutSoundOnlyClips,
    concatCutSegments,
    html5ify,
    fixInvalidDuration,
    extractStreams,
    tryDeleteFiles,
  } = useFfmpegOperations({
    filePath,
    treatInputFileModifiedTimeAsStart,
    treatOutputFileModifiedTimeAsStart,
    isEncoding,
    lossyMode,
    enableOverwriteOutput,
    outputPlaybackRate,
    cutFromAdjustmentFrames,
    cutToAdjustmentFrames,
    appendLastCommandsLog,
    encCustomBitrate: encBitrate,
    appendFfmpegCommandLog,
    ffmpegHwaccel,
    exportGpuAcceleration,
  });

  const {
    previewFilePath,
    setPreviewFilePath,
    usingDummyVideo,
    setUsingDummyVideo,
    userHtml5ifyCurrentFile,
    convertFormatBatch,
    html5ifyAndLoadWithPreferences,
  } = useHtml5ify({
    filePath,
    hasVideo,
    hasAudio,
    workingRef,
    setWorking,
    ensureWritableOutDir,
    customOutDir,
    batchFiles,
    enableAutoHtml5ify,
    setProgress,
    html5ify,
    html5ifyDummy,
    withErrorHandling,
    showGenericDialog,
  });

  const compatPlayerRequired = (
    // if user selected an explicit video or audio stream, and the html5 player does not have any track index corresponding to the selected stream index
    ((activeVideoStreamIndex != null || activeAudioStreamIndexes.size === 1)
      && videoRef.current != null
      && !canHtml5PlayerPlayStreams(
        videoRef.current,
        activeVideoStreamIndex,
        [...activeAudioStreamIndexes][0],
      ))
    // or if selected multiple audio streams (html5 video element doesn't support that)
    || activeAudioStreamIndexes.size > 1
  );
  // if user selected a rotation, but they might want to turn off the rotation preview
  // but allow the user to disable
  const compatPlayerWanted = (isRotationSet && !hideCompatPlayer) || usingDummyVideo;

  const compatPlayerEnabled = (compatPlayerRequired || compatPlayerWanted)
    && (activeVideoStream != null || activeAudioStreams.length > 0);

  useEffect(() => {
    // Reset the user preference when we go from not having compat player to having it
    if (compatPlayerEnabled) setHideCompatPlayer(false);
  }, [compatPlayerEnabled]);

  const shouldShowPlaybackStreamSelector = videoStreams.length > 0
    || audioStreams.length > 0
    || (subtitleStreams.length > 0 && !compatPlayerEnabled);

  const usingPreviewFile = !!previewFilePath;
  const effectiveFilePath = previewFilePath || filePath;
  const fileUri = useMemo(() => {
    if (!effectiveFilePath) return ''; // Setting video src="" prevents memory leak in chromium
    const uri = pathToFileURL(effectiveFilePath).href;
    // https://github.com/mifi/lossless-cut/issues/1674
    if (cacheBuster !== 0) {
      const qs = new URLSearchParams();
      qs.set('t', String(cacheBuster));
      return `${uri}?${qs.toString()}`;
    }
    return uri;
  }, [cacheBuster, effectiveFilePath]);

  // Everything about the open recording except which one it is (see loadMedia, moving straight to another).
  const resetFileState = useCallback(() => {
    console.log('State reset');
    // Saves the closing file's latest state, before it is reset below.
    endProjectSession();
    const video = videoRef.current;
    setCommandedTime(0);
    if (video != null) {
      video.pause();
      video.removeAttribute('src');
      video.load();
    }
    resetVideoPlaybackRate();

    // setWorking();
    setPreviewFilePath(undefined);
    setUsingDummyVideo(false);
    setPlaying(false);
    playingRef.current = false;
    setPlaybackMode(undefined);
    setFileDuration(undefined);
    // A new history, so undo/redo cannot resurrect the previous file's segments.
    cutSegmentsHistory.reset([]);
    setDetectedFileFormat(undefined);
    setRotation(360);
    setProgress(undefined);
    setStartTimeOffset(0);
    setProjectSession(undefined);
    setCurrentClipName(undefined);
    setRenamingSegId(undefined);
    setExternalFilesMeta({});
    setCustomTagsByFile({});
    streamParamsHistory.reset(new Map());
    overlayClipsHistory.reset([]);
    cropShapeHistory.reset('original');
    soundsHistory.reset(noProjectSounds);
    editHistoryOrder.clear();
    setSelectedOverlayId(undefined);
    setDetectedFps(undefined);
    setMainFileMeta(undefined);
    setCopyStreamIdsByFile({});
    setStreamsSelectorShown(false);
    setZoom(1);
    setShortestFlag(false);
    setZoomWindowStartTime(0);
    setSubtitlesByStreamId({});
    setActiveAudioStreamIndexes(new Set());
    setActiveVideoStreamIndex(undefined);
    setActiveSubtitleStreamIndex(undefined);
    setHideCompatPlayer(false);
    setExportConfirmOpen(false);
    setOutputPlaybackRateState(1);
    setCurrentFileExportCount(0);
    setPickedClipIds([]);
  }, [
    cropShapeHistory,
    editHistoryOrder,
    endProjectSession,
    overlayClipsHistory,
    resetVideoPlaybackRate,
    setProgress,
    soundsHistory,
    streamParamsHistory,
    videoRef,
    setCommandedTime,
    setPreviewFilePath,
    setUsingDummyVideo,
    setPlaying,
    playingRef,
    setPlaybackMode,
    cutSegmentsHistory,
    setDetectedFileFormat,
    setCopyStreamIdsByFile,
    setSubtitlesByStreamId,
    setOutputPlaybackRateState,
  ]);

  const resetState = useCallback(() => {
    resetFileState();
    setFilePath(undefined);
  }, [resetFileState]);

  const showNotNativelySupportedMessage = useCallback(() => {
    // The simple editor just plays what it can, without telling how ("never give the machinery away").
    if (simpleMode) return;
    showNotification({
      timer: 13000,
      text: i18n.t(
        'File is not natively supported. Preview playback may be slow and of low quality, but the final export will be lossless. You may convert the file from the menu for a better preview.',
      ),
    });
  }, [showNotification, simpleMode]);

  const showPreviewFileLoadedMessage = useCallback(
    (fileName: string) => {
      showNotification({
        icon: 'info',
        text: i18n.t('Loaded existing preview file: {{ fileName }}', {
          fileName,
        }),
      });
    },
    [showNotification],
  );

  const handleHideCompatPlayerClick = useCallback(() => {
    setHideCompatPlayer(true);
    setPreviewFilePath(undefined);
    setUsingDummyVideo(false);
  }, [setHideCompatPlayer, setPreviewFilePath, setUsingDummyVideo]);

  const makeSmoothPreviewCopy = useCallback(() => userHtml5ifyCurrentFile({ speed: hasAudio || !hasVideo ? 'slow-audio' : 'slow' }), [hasAudio, hasVideo, userHtml5ifyCurrentFile]);

  // Only offer a way out that would replace the assisted player: a preview copy stands in for a file the normal player
  // can't play, but rotation previews and some track choices keep using the original file.
  const compatPlayerFailedCard = useMemo(() => {
    if (compatPlayerRequired) return { hint: t('Try moving the playhead further in.') };
    if (usingDummyVideo) return { hint: t('Try moving the playhead further in, or make a preview copy instead.'), action: { label: t('Make a preview copy'), onClick: makeSmoothPreviewCopy } };
    return { hint: t('Try moving the playhead further in, or turn off the rotation preview.'), action: { label: t('Turn off rotation preview'), onClick: handleHideCompatPlayerClick } };
  }, [compatPlayerRequired, handleHideCompatPlayerClick, makeSmoothPreviewCopy, t, usingDummyVideo]);

  const {
    captureFrameFromTag,
    captureFrameFromFfmpeg,
    captureFrameToClipboard,
    captureFramesRange,
  } = useFrameCapture({
    appendFfmpegCommandLog,
    formatTimecode,
    treatInputFileModifiedTimeAsStart,
    treatOutputFileModifiedTimeAsStart,
    fileDuration,
  });

  const getNewJumpIndex = (oldIndex: number, direction: -1 | 1) => Math.max(oldIndex + direction, 0);

  const jumpSeg = useCallback(
    (params: ({ abs: number } | { rel: -1 | 1 }) & { seek?: true }) => {
      const clamp = (v: number) => Math.max(0, Math.min(v, cutSegments.length - 1));

      const seek = (index: number) => {
        const segment = cutSegments[index];
        if (!params.seek || segment == null) return;
        placePlayhead(segment.segId);
        seekAbs(segment.start);
      };

      if ('abs' in params) {
        const index = clamp(params.abs);
        setCurrentSegIndex(index);
        seek(index);
      } else {
        setCurrentSegIndex((old) => {
          const index = clamp(getNewJumpIndex(old, params.rel));
          seek(index);
          return index;
        });
      }
    },
    [cutSegments, placePlayhead, seekAbs, setCurrentSegIndex],
  );

  const togglePlay = useCallback(
    ({
      resetPlaybackRate,
      requestPlaybackMode,
    }:
      | { resetPlaybackRate?: boolean; requestPlaybackMode?: PlaybackMode }
      | undefined = {}) => {
      setPlaybackMode(requestPlaybackMode);

      if (playingRef.current) {
        pause();
        return;
      }

      // If we are using a special playback mode, we might need to do more:
      if (playbackModeRef.current != null) {
        const selectedSegmentsWithoutMarkers = filterNonMarkers(selectedSegments);
        const segmentAtCursor = cutSegments[findSegmentsAtCursor(commandedTimeRef.current)[0] ?? -1];
        const selectedSegmentAtCursor = selectedSegmentsWithoutMarkers.find(
          (selectedSegment) => selectedSegment.segId === segmentAtCursor?.segId,
        );
        const isSomeSegmentAtCursor = selectedSegmentAtCursor != null
          && commandedTimeRef.current != null
          && selectedSegmentAtCursor.end != null
          && selectedSegmentAtCursor.end - commandedTimeRef.current > 0.1;
        if (!isSomeSegmentAtCursor) {
          // if a segment is already at cursor, don't do anything
          // if no segment at cursor, and looping playback mode, continue looping
          if (
            playbackModeRef.current === 'play-selected-segments'
            || playbackModeRef.current === 'loop-selected-segments'
          ) {
            const firstSelectedSegment = selectedSegmentsWithoutMarkers[0];
            if (firstSelectedSegment != null) {
              const index = cutSegments.findIndex(
                (segment) => segment.segId === firstSelectedSegment.segId,
              );
              if (index !== -1) setCurrentSegIndex(index);
              seekAbs(firstSelectedSegment.start);
            }
          } else if (currentCutSeg != null) {
            // for all other playback modes, seek to start of current segment
            seekAbs(currentCutSeg.start);
          }
        }
      }
      play(resetPlaybackRate);
    },
    [
      setPlaybackMode,
      playingRef,
      playbackModeRef,
      play,
      pause,
      selectedSegments,
      commandedTimeRef,
      currentCutSeg,
      cutSegments,
      findSegmentsAtCursor,
      setCurrentSegIndex,
      seekAbs,
    ],
  );

  const onTimeUpdate = useCallback<ReactEventHandler<HTMLVideoElement>>(
    (e) => {
      const { currentTime } = e.currentTarget;
      // Paused, the commanded time is what's shown (relevantTime ignores the player's); a landed seek's
      // timeupdate shouldn't re-render the whole editor a second time.
      if (!playingRef.current || isRecovering()) return;
      if (timeStore.getPlayerTime() === currentTime) return;
      setPlayerTime(currentTime);

      const segmentsAtCursorIndexes = findSegmentsAtCursor(
        commandedTimeRef.current,
      );
      const firstSegmentAtCursorIndex = segmentsAtCursorIndexes[0];
      const playingSegment = firstSegmentAtCursorIndex != null
        ? cutSegments[firstSegmentAtCursorIndex]
        : undefined;

      if (
        playbackModeRef.current != null
        && playingRef.current
        && playingSegment
        && playingSegment.end != null
      ) {
        const nextAction = getPlaybackAction({
          playbackMode: playbackModeRef.current,
          currentTime,
          playingSegment: {
            start: playingSegment.start,
            end: playingSegment.end,
          },
        });

        const exit = () => {
          setPlaybackMode(undefined);
          pause();
        };

        if (nextAction != null) {
          console.log(nextAction);
          if (nextAction.nextSegment) {
            const selectedSegmentsWithoutMarkers = filterNonMarkers(selectedSegments);

            const index = selectedSegmentsWithoutMarkers.findIndex(
              (selectedSegment) => selectedSegment.segId === playingSegment.segId,
            );
            let newSelectedSegmentIndex = getNewJumpIndex(
              index !== -1 ? index : 0,
              1,
            );
            if (
              newSelectedSegmentIndex
              > selectedSegmentsWithoutMarkers.length - 1
            ) {
              // have reached end of last segment
              if (playbackModeRef.current === 'loop-selected-segments') newSelectedSegmentIndex = 0; // start over
              else if (playbackModeRef.current === 'play-selected-segments') exit();
            }
            const nextSelectedSegment = selectedSegmentsWithoutMarkers[newSelectedSegmentIndex];
            if (nextSelectedSegment != null) {
              seekAbs(nextSelectedSegment.start);
              const newIndex = cutSegments.findIndex(
                (segment) => segment.segId === nextSelectedSegment.segId,
              );
              if (newIndex !== -1) setCurrentSegIndex(newIndex);
            }
          }
          if (nextAction.seekTo != null) {
            seekAbs(nextAction.seekTo);
          }
          if (nextAction.exit) {
            exit();
          }
        }
      }
    },
    [
      commandedTimeRef,
      cutSegments,
      isRecovering,
      findSegmentsAtCursor,
      pause,
      playbackModeRef,
      playingRef,
      seekAbs,
      selectedSegments,
      setCurrentSegIndex,
      setPlaybackMode,
      setPlayerTime,
      timeStore,
    ],
  );

  const closeFileWithConfirm = useCallback(async () => {
    if (!isFileOpened || workingRef.current) return;

    if (
      askBeforeClose
      && !(await confirmDialog({
        focusConfirm: true,
        description: i18n.t('Are you sure you want to close the current file?'),
      }))
    ) return;

    resetState();
    clearSegments();
  }, [
    isFileOpened,
    workingRef,
    askBeforeClose,
    confirmDialog,
    resetState,
    clearSegments,
  ]);

  // The title bar's logo, with a recording open: back to the start screen, as File > Close does.
  const goHome = useCallback(() => { closeFileWithConfirm(); }, [closeFileWithConfirm]);

  const closeBatch = useCallback(async () => {
    if (
      askBeforeClose
      && !(await confirmDialog({
        focusConfirm: true,
        description: i18n.t(
          'Are you sure you want to close the loaded batch of files?',
        ),
      }))
    ) return;
    setBatchFiles([]);
    setSelectedBatchFiles([]);
  }, [askBeforeClose, confirmDialog]);

  const batchListRemoveFile = useCallback((path: string | undefined) => {
    setBatchFiles((existingBatch) => {
      const index = existingBatch.findIndex(
        (existingFile) => existingFile.path === path,
      );
      if (index === -1) return existingBatch;
      const newBatch = [...existingBatch];
      newBatch.splice(index, 1);
      const newItemAtIndex = newBatch[index];
      if (newItemAtIndex != null) setSelectedBatchFiles([newItemAtIndex.path]);
      else if (newBatch.length > 0) setSelectedBatchFiles([newBatch[0]!.path]);
      else setSelectedBatchFiles([]);
      return newBatch;
    });
  }, []);

  const commonSettings = useMemo(() => {
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { keyBindings: _keyBindings, ...rest } = allUserSettings.settings;
    return { ...rest, ffmpegVersion: ffmpegInfo?.program_version.version };
  }, [allUserSettings.settings, ffmpegInfo?.program_version.version]);

  const openSendReportDialogWithState = useCallback(
    async (err?: unknown) => {
      const state = {
        ...commonSettings,

        filePath,
        fileFormat,
        externalFilesMeta,
        mainStreams,
        copyStreamIdsByFile,
        cutSegments: cutSegments.map((s) => ({ start: s.start, end: s.end })),
        mainFileFormat,
        rotation,
        shortestFlag,
        effectiveExportMode,
      };

      openSendReportDialog({ err, state });
    },
    [
      commonSettings,
      copyStreamIdsByFile,
      cutSegments,
      effectiveExportMode,
      externalFilesMeta,
      fileFormat,
      filePath,
      mainFileFormat,
      mainStreams,
      rotation,
      shortestFlag,
    ],
  );

  const openSendConcatReportDialogWithState = useCallback(
    async (err: unknown, reportState?: object) => {
      const state = { ...commonSettings, ...reportState };
      openSendReportDialog({ err, state });
    },
    [commonSettings],
  );

  const handleConcatFailed = useCallback(
    async (err: unknown, reportState: object) => {
      const sendErrorReport = await showConcatFailedDialog({ fileFormat, simpleMode });
      if (sendErrorReport) openSendConcatReportDialogWithState(err, reportState);
    },
    [fileFormat, simpleMode, openSendConcatReportDialogWithState],
  );

  /** The shelf moves an exported clip to the bottom and doesn't offer its exports as clips. */
  const rememberExportedClip = useCallback((source: string, sourceIdentity: FileIdentity | undefined, outputs: string[]) => {
    if (outputs.length === 0) return;
    setShelfExports((list) => rememberShelfExport(list, {
      source,
      sourceSize: sourceIdentity?.size,
      sourceModifiedAt: sourceIdentity?.mtimeMs,
      outputs,
      exportedAt: Date.now(),
    }, isWindows || isMac));
  }, [setShelfExports]);

  // The selected clips (segmentsToExport without chapters-only), as a size-limited export never keeps the
  // recording whole: see isChaptersOnlyExport.
  const sizeLimitedSegmentsForExport = useMemo<SegmentToExport[]>(() => {
    if (segmentsOrInverse.selected.length > 0) return segmentsOrInverse.selected;
    if (!isDurationValid(fileDuration)) return [];

    const { start, end } = currentCutSegOrWholeTimeline;
    if (!(end > start)) return [];

    return [
      {
        start,
        end,
        originalIndex: currentSegIndexSafe ?? 0,
        name: currentCutSeg?.name,
        tags: currentCutSeg?.tags,
        speed: currentCutSeg?.speed,
        crop: currentCutSeg?.crop,
        audioGainDb: currentCutSeg?.audioGainDb,
        audioMuted: currentCutSeg?.audioMuted,
      },
    ];
  }, [
    currentCutSeg,
    currentCutSegOrWholeTimeline,
    currentSegIndexSafe,
    fileDuration,
    segmentsOrInverse.selected,
  ]);

  const generateCutFileNamesForFormat = useCallback(
    async (
      template: string,
      outputFormatOverride?: string,
      fallbackTemplate?: string,
      segmentsOverride: SegmentToExport[] = segmentsToExport,
    ) => {
      invariant(fileFormat != null && outputDir != null && filePath != null && exportNamingSourcePath != null);
      const outputFormat = outputFormatOverride ?? fileFormat;
      const isFormatForced = outputFormatOverride != null;
      return generateCutFileNamesRaw({
        fileDuration,
        exportCount,
        currentFileExportCount,
        segmentsToExport: segmentsOverride,
        template,
        formatTimecode,
        isCustomFormatSelected: isFormatForced ? true : isCustomFormatSelected,
        fileFormat: outputFormat,
        sourceFile: { path: exportNamingSourcePath, ...mainFileMeta },
        // The naming source path follows the (renameable) clip name, so it is not
        // necessarily the file on disk. Both, and any added file, are off limits as destinations.
        protectedPaths: exportProtectedPaths,
        outputDir,
        safeOutputFileName,
        maxLabelLength,
        outputFileNameMinZeroPadding,
        fallbackTemplate,
        // The simple editor without a file name of the user's own: a named clip's file is its name.
        nameAfterClips: simpleMode && cutFileTemplate == null && template === defaultCutFileTemplate,
      });
    },
    [
      currentFileExportCount,
      cutFileTemplate,
      exportCount,
      exportNamingSourcePath,
      exportProtectedPaths,
      fileDuration,
      fileFormat,
      filePath,
      formatTimecode,
      isCustomFormatSelected,
      mainFileMeta,
      maxLabelLength,
      outputDir,
      outputFileNameMinZeroPadding,
      safeOutputFileName,
      segmentsToExport,
      simpleMode,
    ],
  );

  const generateCutFileNames = useCallback(
    async (template: string) => generateCutFileNamesForFormat(template),
    [generateCutFileNamesForFormat],
  );
  const generateSizeLimitedCustomCutFileNames = useCallback(
    async (template: string) => generateCutFileNamesForFormat(
      template,
      'mp4',
      defaultSizeLimitedCutFileTemplate,
      sizeLimitedSegmentsForExport,
    ),
    [generateCutFileNamesForFormat, sizeLimitedSegmentsForExport],
  );

  const generateCutMergedFileNamesForFormat = useCallback(
    async (
      template: string,
      outputFormatOverride?: string,
      fallbackTemplate?: string,
      segmentLabels: string[] = segmentsToExport.map((seg) => seg.name ?? ''),
    ) => {
      invariant(fileFormat != null && outputDir != null && filePath != null && exportNamingSourcePath != null);
      const outputFormat = outputFormatOverride ?? fileFormat;
      const isFormatForced = outputFormatOverride != null;
      return generateCutMergedFileNamesRaw({
        template,
        isCustomFormatSelected: isFormatForced ? true : isCustomFormatSelected,
        fileFormat: outputFormat,
        // with its probe data and stats, as for the clips' names, or `FILES[0].size` etc. are missing
        sourceFile: { path: exportNamingSourcePath, ...mainFileMeta },
        protectedPaths: exportProtectedPaths,
        outputDir,
        safeOutputFileName,
        maxLabelLength,
        exportCount,
        currentFileExportCount,
        segLabels: segmentLabels,
        fallbackTemplate,
      });
    },
    [
      currentFileExportCount,
      exportCount,
      exportNamingSourcePath,
      exportProtectedPaths,
      fileFormat,
      filePath,
      isCustomFormatSelected,
      mainFileMeta,
      maxLabelLength,
      outputDir,
      safeOutputFileName,
      segmentsToExport,
    ],
  );

  const generateCutMergedFileNames = useCallback(
    async (template: string) => generateCutMergedFileNamesForFormat(template),
    [generateCutMergedFileNamesForFormat],
  );
  const generateSizeLimitedCustomCutMergedFileNames = useCallback(
    async (template: string) => generateCutMergedFileNamesForFormat(
      template,
      'mp4',
      defaultSizeLimitedCutMergedFileTemplate,
      sizeLimitedSegmentsForExport.map((seg) => seg.name ?? ''),
    ),
    [generateCutMergedFileNamesForFormat, sizeLimitedSegmentsForExport],
  );

  const generateMergedFileNames = useCallback(
    async (params: GenerateMergedOutFileNamesParams) => generateMergedFileNamesRaw({
      ...params,
      // A merge reads every file in the batch, and the file open in the editor is being
      // read too, so none of them may be named as the destination.
      protectedPaths: getMergeProtectedPaths({
        sourcePaths: params.sourceFiles.map((sourceFile) => sourceFile.path),
        alsoProtect: [filePath],
      }),
      isCustomFormatSelected,
      safeOutputFileName,
      maxLabelLength,
      exportCount,
    }),
    [exportCount, filePath, isCustomFormatSelected, maxLabelLength, safeOutputFileName],
  );

  const userConcatFiles = useCallback(
    async ({
      paths,
      includeAllStreams,
      streams,
      fileFormat: outFormat,
      clearBatchFilesAfterConcat,
      generatedFileNames,
    }: {
      paths: string[];
      includeAllStreams: boolean;
      streams: FFprobeStream[];
      fileFormat: string;
      clearBatchFilesAfterConcat: boolean;
      generatedFileNames: GeneratedOutFileNames;
    }) => {
      if (workingRef.current) return;

      const firstPath = paths[0];
      if (!firstPath) return;

      try {
        // need to ensure the output dir is writable, because the user might not yet have opened a file, and so MAS might not yet have access to write the dir
        const newCustomOutDir = await ensureWritableOutDir({
          inputPath: firstPath,
          outDir: customOutDir,
        });
        if (newCustomOutDir !== customOutDir) {
          // throw user back to the concat dialog because now things might have changed (which could affect overwriting files etc!)
          // also if the user cancels the dialog, `DirectoryAccessDeclinedError` will be thrown and we will return (see catch below)
          return;
        }

        // only after ensuring out dir access, we can close the concat dialog
        setConcatDialogOpen(false);
        setWorking({ text: i18n.t('Merging') });

        const warnings = new Set<string>();
        const notices = new Set<string>();

        const { fileNames, problems } = generatedFileNames;
        if (problems.error != null) {
          console.warn(
            'Merged file name invalid, using default instead',
            fileNames[0],
          );
          warnings.add(problems.error);
          warnings.add(t('Fell back to default output file name'));
        }
        addSourceSafetyNotice(problems.sourceSafetyAdjustments, notices);

        const outDir = getOutDir(customOutDir, firstPath);

        const [fileName] = fileNames;
        invariant(fileName != null);
        const outPath = getOutPath({
          customOutDir,
          filePath: firstPath,
          fileName,
        });

        // The names were generated when the concat dialog opened; the batch list, the
        // output directory or the template may have changed since. Re-check against every
        // file this merge reads before anything is written or deleted.
        await assertOutPathsNotSource({
          outPaths: [outPath],
          protectedPaths: getMergeProtectedPaths({ sourcePaths: paths, alsoProtect: [filePath] }),
          message: i18n.t('ClipPress will not merge onto one of the files it is reading from. Choose a different output name or folder.'),
        });

        let chaptersFromSegments: Awaited<
          ReturnType<typeof createChaptersFromSegments>
        >;
        if (segmentsToChapters) {
          const chapterNames = paths.map((path) => parsePath(path).name);
          chaptersFromSegments = await createChaptersFromSegments({
            segmentPaths: paths,
            chapterNames,
          });
        }

        let inputSize: number;
        try {
          inputSize = sum(await readFileSizes(paths));
        } catch (err) {
          console.warn('Unable to read input file sizes', err);
          throw makeSourceFileAccessError();
        }

        // console.log('merge', paths);
        const metadataFromPath = paths[0];
        invariant(metadataFromPath != null);

        await maybeMkDeepOutDir({ outputDir: outDir, fileOutPath: outPath });

        const { haveExcludedStreams, created } = await concatFiles({
          paths,
          outPath,
          outDir,
          outFormat,
          metadataFromPath,
          includeAllStreams,
          streams,
          ffmpegExperimental,
          onProgress: setProgress,
          preserveMovData,
          movFastStart,
          preserveMetadataOnMerge,
          chapters: chaptersFromSegments,
        });

        if (created) {
          try {
            const outputSize = await readFileSize(outPath);
            const sizeCheckResult = checkFileSizes(inputSize, outputSize);
            if (sizeCheckResult != null) warnings.add(sizeCheckResult);
          } catch (error) {
            console.warn('Merge completed but its size could not be read', error);
            warnings.add(i18n.t('The merge finished, but its final size could not be checked.'));
          }
        }

        if (clearBatchFilesAfterConcat) closeBatch();
        if (!includeAllStreams && haveExcludedStreams) {
          notices.add(
            i18n.t(
              'Some extra tracks have been discarded. You can change this option before merging.',
            ),
          );
        }
        if (!created) notices.add(i18n.t('No new files were written'));

        if (!hideAllNotifications) {
          showOsNotification(i18n.t(created ? 'Merge finished' : 'No new files were written'));
          openConcatFinishedDialog({
            filePath: outPath,
            notices: simpleMode ? [] : [...notices],
            // The simple editor has no Details: what matters there shows plainly.
            highlight: simpleMode && !includeAllStreams && haveExcludedStreams ? i18n.t('Some extra tracks have been discarded. You can change this option before merging.') : undefined,
            warnings: [...warnings],
            created,
            showAdvice: !simpleMode,
          });
        }
      } catch (err) {
        if (err instanceof DirectoryAccessDeclinedError || isAbortedError(err)) return;

        showOsNotification(i18n.t('Failed to merge'));

        if (isExecaError(err)) {
          console.log('stdout:', getStdioString(err.stdout));
          console.error('stderr:', getStdioString(err.stderr));

          if (isOutOfSpaceError(err)) {
            showDiskFull();
            return;
          }
          if (isMuxNotSupported(err)) {
            showMuxNotSupported();
            return;
          }
        }

        if (err instanceof OutputNotWritableError) {
          showOutputNotWritable();
          return;
        }

        if (err instanceof UserFacingError) {
          errorToast(err.message);
          return;
        }

        const reportState = {
          includeAllStreams,
          streams,
          outFormat,
          clearBatchFilesAfterConcat,
        };
        handleConcatFailed(err, reportState);
      } finally {
        setWorking(undefined);
        setProgress(undefined);
      }
    },
    [
      setProgress,
      simpleMode,
      workingRef,
      ensureWritableOutDir,
      customOutDir,
      filePath,
      setWorking,
      segmentsToChapters,
      concatFiles,
      ffmpegExperimental,
      preserveMovData,
      movFastStart,
      preserveMetadataOnMerge,
      closeBatch,
      hideAllNotifications,
      t,
      showOsNotification,
      openConcatFinishedDialog,
      handleConcatFailed,
    ],
  );

  const cleanupFiles = useCallback(
    async (cleanupChoices2: CleanupChoicesType) => {
      // Store paths before we reset state
      const savedPaths = {
        previewFilePath,
        sourceFilePath: filePath,
        // Every copy ("Both" keeps two): one left behind would bring the edits back.
        projectFilePaths: projectFileSavePaths ?? [],
      };

      if (cleanupChoices2.closeFile) {
        batchListRemoveFile(savedPaths.sourceFilePath);

        // close the file
        resetState();
        clearSegments();
      }

      await withErrorHandling(async () => {
        const abortController = new AbortController();
        setWorking({ text: i18n.t('Cleaning up'), abortController });
        console.log('Cleaning up files', cleanupChoices2);

        // Closing the file saves its project, which must not land after the project file is deleted.
        await whenProjectSaved();

        const pathsToDelete: string[] = [];
        if (cleanupChoices2.trashTmpFiles && savedPaths.previewFilePath) pathsToDelete.push(savedPaths.previewFilePath);
        const { projectFilePaths } = savedPaths;
        if (cleanupChoices2.trashProjectFile) pathsToDelete.push(...projectFilePaths);
        if (cleanupChoices2.trashSourceFile && savedPaths.sourceFilePath) pathsToDelete.push(savedPaths.sourceFilePath);

        await deleteFiles({
          paths: pathsToDelete,
          deleteIfTrashFails: cleanupChoices2.deleteIfTrashFails,
          // The original recording is only ever moved to the Recycle Bin, never deleted permanently.
          protectedPaths: savedPaths.sourceFilePath != null ? [savedPaths.sourceFilePath] : [],
          signal: abortController.signal,
          // The project file is deleted between its saves, so that no save from before (one that
          // failed and is tried again when the app closes, say) brings it back once it is gone.
          // While it is still there (deleting it failed or was cancelled), it holds an older
          // state, and a failed save of it is kept and tried again.
          runDeletion: (deletePath, deletion) => (projectFilePaths.includes(deletePath) ? deleteProjectFile(deletePath, deletion) : deletion()),
        });
      }, i18n.t('Unable to delete file'));
      // The clip may have gone to the Recycle Bin: don't offer it as the next one.
      refreshShelf();
    },
    [
      refreshShelf,
      batchListRemoveFile,
      clearSegments,
      deleteProjectFile,
      filePath,
      previewFilePath,
      projectFileSavePaths,
      resetState,
      setWorking,
      whenProjectSaved,
      withErrorHandling,
    ],
  );

  const closeCurrentFileAfterExport = useCallback(() => {
    if (filePath == null) return;
    batchListRemoveFile(filePath);
    resetState();
    clearSegments();
  }, [batchListRemoveFile, clearSegments, filePath, resetState]);

  // Set once openShelfClip exists (further down), for the result's Next clip.
  const openShelfClipRef = useRef<(path: string) => void>();

  /**
   * The end of every export: copies the video (Settings > Export > Copy the video after exporting), shows the result,
   * and closes the recording when "After exporting" says so. With another clip to do on the shelf, the result offers it
   * and the recording only closes once the result is dismissed, so the next clip is one click away.
   */
  // A batch running ("Export N edited"): each recording's export adds its files here instead of showing its own result.
  const exportBatchRef = useRef<{ exported: string[], sizes: Map<string, number>, failed: string[], warnings: string[], cancelled: boolean }>();

  const finishExport = useCallback(({ exportedPaths, sizes, warnings, mergedPath, closeAfter, showResult }: {
    exportedPaths: string[],
    sizes: ReadonlyMap<string, number>,
    warnings: string[],
    mergedPath?: string | undefined,
    closeAfter: boolean,
    showResult: (extras: { sizes: ReadonlyMap<string, number>, autoCopied?: Promise<boolean> | undefined, nextClipName?: string | undefined, mergedPath?: string | undefined, originalPath?: string | undefined }) => Promise<'next' | undefined>,
  }) => {
    const batch = exportBatchRef.current;
    if (batch != null) {
      batch.exported.push(...exportedPaths);
      sizes.forEach((size, path) => batch.sizes.set(path, size));
      // Each recording's warnings show on the one result, under its name.
      if (filePath != null) batch.warnings.push(...warnings.map((warning) => `${basename(filePath)}: ${warning}`));
      setBatchProtectedPaths((paths) => [...paths, ...exportedPaths]);
      return;
    }
    const copyPaths = mergedPath != null ? [mergedPath] : exportedPaths;
    const autoCopied = copyAfterExport && isWindows && copyPaths.length > 0
      ? mainApi.copyFilesToClipboard(copyPaths).then(() => true, (err: unknown) => {
        console.warn('Unable to copy the exported video', err);
        return false;
      })
      : undefined;
    const next = exportedPaths.length > 0 ? offeredNextClip : undefined;
    const result = hideAllNotifications ? undefined : showResult({ sizes, autoCopied, nextClipName: next?.name, mergedPath, originalPath: filePath });
    if (result == null || next == null) {
      if (closeAfter) closeCurrentFileAfterExport();
      return;
    }
    result.then((choice) => {
      if (choice === 'next') openShelfClipRef.current?.(next.path);
      else if (closeAfter) closeCurrentFileAfterExport();
    });
  }, [closeCurrentFileAfterExport, copyAfterExport, filePath, hideAllNotifications, offeredNextClip]);

  /**
   * An export that came out empty (an MP4 header with no picture or sound: a few hundred bytes) is never shown as
   * exported. Only each file's size, which costs nothing next to the export; the file isn't read again. An empty file is
   * removed; when every file is empty, the export failed.
   */
  const keepNonEmptyExports = useCallback(async (paths: string[], warnings: Set<string>) => {
    const sizes = await Promise.all(paths.map(async (path) => lstat(path).then((stats: { size: number }) => Number(stats.size), () => undefined)));
    const empty = paths.filter((_path, index) => sizes[index] != null && sizes[index]! < emptyExportBytes);
    // For the result, which shows them.
    const keptSizes = new Map(paths.flatMap((path, index) => (sizes[index] != null ? [[path, sizes[index]!] as const] : [])));
    if (empty.length === 0) return { kept: paths, sizes: keptSizes, removedAny: false };
    await tryDeleteFiles(empty);
    if (empty.length === paths.length) throw new EmptyExportError();
    for (const path of empty) warnings.add(i18n.t('{{file}} came out empty and was removed.', { file: basename(path) }));
    // A file removed: not every planned file was made, so the original is never recycled for this export.
    return { kept: paths.filter((path) => !empty.includes(path)), sizes: keptSizes, removedAny: true };
  }, [tryDeleteFiles]);

  /**
   * The "Export failed" card, for any export that didn't work: the clip, one plain line why, the full message behind
   * Details. Try again runs the same export; Report copies the message and opens the bug report page (advanced mode's has
   * LosslessCut's report, with the settings and tracks in it).
   */
  const showExportFailed = useCallback((err: unknown, retry: () => void) => {
    const first = segmentsToExport[0];
    const name = segmentsToExport.length === 1 && first != null
      ? (first.name || (filePath != null ? parsePath(filePath).name : ''))
      : t('{{count}} clips', { count: segmentsToExport.length });
    const picture = first != null && first.end != null
      ? pickExportFrames(filmstrip.store.get().frames, [{ start: first.start, end: first.end, outputDuration: getSegmentOutputDuration(first, outputPlaybackRate) }], 1)[0]?.url
      : undefined;
    const reason = (() => {
      if (err instanceof EmptyExportError) return t('The export came out empty.');
      if (err instanceof OutputNotWritableError) return t('ClipPress can\'t save to that folder.');
      if (err instanceof UserFacingError) return err.message;
      if (isExecaError(err)) {
        if (isOutOfSpaceError(err)) return t('The drive is full.');
        if (isMuxNotSupported(err)) return simpleMode ? t('This file type can\'t hold these tracks.') : t('This format can\'t hold these tracks. Try another format, or fewer tracks.');
        // Ended by Windows rather than by FFmpeg itself (a crash, the card's driver).
        if (simpleMode && (err.signal != null || (err.exitCode != null && err.exitCode > 255))) return t('The encoder stopped unexpectedly.');
      }
      if (simpleMode || !isExecaError(err)) return t('Something went wrong while exporting.');
      // Advanced mode has the controls that often help.
      return safeOutputFileName
        ? t('Something went wrong while exporting. Another format, fewer tracks or the other cut mode may work.')
        : t('Something went wrong while exporting. Another format, fewer tracks, the other cut mode or safe file names may work.');
    })();
    // What went wrong first (FFmpeg's last lines), then the command that ran.
    const details = [
      `ClipPress ${appVersion}`,
      ...(isExecaError(err)
        ? [getStdioString(err.stderr)?.trim().split(/\r?\n/).slice(-40).join('\n') ?? '', '', err.shortMessage]
        : [err instanceof Error ? err.message : String(err)]),
    ].join('\n').trim();
    openExportFailedDialog({ name, picture, reason, details }).then((choice) => {
      if (choice === 'retry') retry();
      // Once the card is gone: closing, it takes the focus back, and Escape wouldn't reach the report.
      if (choice === 'report' && !simpleMode) setTimeout(() => openSendReportDialogWithState(err), Dialog.closeFadeMs);
      else if (choice === 'report') {
        mainApi.writeClipboardText(details).catch((copyErr: unknown) => console.error('Could not copy to the clipboard', copyErr));
        electron.shell.openExternal(publicBugReportUrl).catch((openErr: unknown) => console.error('Could not open the bug report page', openErr));
        showNotification({ icon: 'info', text: t('The details are copied: paste them into the report.') });
      }
    }, (dialogErr: unknown) => console.error('Could not show the failed export', dialogErr));
  }, [filePath, filmstrip.store, openExportFailedDialog, openSendReportDialogWithState, outputPlaybackRate, safeOutputFileName, segmentsToExport, showNotification, simpleMode, t]);

  /**
   * Settings > Export > After exporting > "Move the original to the Recycle Bin". Only after every planned file was
   * written and checked, only through the Recycle Bin, and never if the original changed during the export.
   * Returns whether the recording was closed for it.
   */
  const recycleOriginalAfterExport = useCallback(async ({ wanted, exportSignal, cleanupAfter, sourcePath, sourceIdentity, allPlannedCreated, soundLeftOut, soundsIncomplete, exportedPaths, notices, warnings, highlights }: {
    wanted: boolean,
    /** The export's Cancel: pressed at any point, the original stays. */
    exportSignal: AbortSignal,
    /** The clean-up that runs after this export, if any: its project file box decides whether the edits go too. */
    cleanupAfter: CleanupChoicesType | undefined,
    sourcePath: string,
    sourceIdentity: FileIdentity | undefined,
    allPlannedCreated: boolean,
    /** The recording's sound couldn't go into the export: the original is the only place that has it. */
    soundLeftOut: boolean,
    /** An added sound or a quiet stretch couldn't go into the export: it has to be made again from the original. */
    soundsIncomplete: boolean,
    exportedPaths: string[],
    notices: Set<string>,
    warnings: Set<string>,
    /** Shown in the result dialog without opening Details. */
    highlights: Set<string>,
  }) => {
    if (!wanted) return false;
    // The simple editor's result has no Details: that the original was kept shows plainly there.
    const keptNotices = simpleMode ? highlights : notices;
    if (exportSignal.aborted) {
      keptNotices.add(i18n.t('The original recording was kept, because this was cancelled.'));
      return false;
    }
    if (!allPlannedCreated || exportedPaths.length === 0) {
      keptNotices.add(i18n.t('The original recording was kept, because not every file was exported.'));
      return false;
    }
    if (soundLeftOut) {
      keptNotices.add(i18n.t("The original recording was kept, because its sound isn't in the export."));
      return false;
    }
    if (soundsIncomplete) {
      // Why is the warning beside it.
      keptNotices.add(i18n.t('The original recording was kept.'));
      return false;
    }
    // Cancel works throughout: the original is kept unless everything below runs to the end.
    const abortController = new AbortController();
    const cancelled = () => abortController.signal.aborted;
    const keptBecauseCancelled = () => keptNotices.add(i18n.t('The original recording was kept, because this was cancelled.'));
    setWorking({ text: i18n.t('Checking the exported files'), abortController });
    const check = await verifyExportedFiles(exportedPaths, { statFile: statOutput, probe: probeOutput, isCancelled: cancelled });
    if (cancelled()) {
      keptBecauseCancelled();
      return false;
    }
    if (!check.ok) {
      warnings.add(i18n.t('The original recording was kept, because this exported file could not be checked: {{file}}', { file: parsePath(check.path).base }));
      return false;
    }

    // The preview holds the recording open, so close it (and let its project save) before recycling it.
    batchListRemoveFile(sourcePath);
    resetState();
    clearSegments();
    await whenProjectSaved();

    setWorking({ text: i18n.t('Moving the original to the Recycle Bin'), abortController });
    const result = await recycleOriginal(sourcePath, sourceIdentity, { identify: identifyFile, trash: trashFile, exists: fileExists, isCancelled: cancelled });
    if (!result.recycled && result.reason === 'cancelled') {
      keptBecauseCancelled();
    } else if (result.recycled) {
      // Not in Recent as "Missing": ClipPress recycled it on purpose, and the result says so.
      setRecentFiles((list) => removeRecentFile(list, sourcePath, isWindows || isMac));
      // Settings > Editing > Your edits > "Recycle edits with the original": every copy of them, so none brings them back (#91).
      const editsRecycled = shouldRecycleEditsWithOriginal(trashProjectWithSource, cleanupAfter) && (await recycleRecordingProjectCopies(sourcePath, customOutDir, deleteProjectFile)) > 0;
      highlights.add(editsRecycled
        ? i18n.t('The original recording and its edits were moved to the Recycle Bin.')
        : i18n.t('The original recording was moved to the Recycle Bin.'));
    } else if (result.reason === 'changed') {
      warnings.add(i18n.t('The original recording was kept, because it changed during the export.'));
    } else if (result.reason === 'refused') {
      warnings.add(i18n.t('ClipPress kept the original recording: it could not be moved to the Recycle Bin. It may be too large for the Recycle Bin, on a drive without one, or still in use.'));
    }
    return true;
  }, [batchListRemoveFile, clearSegments, customOutDir, deleteProjectFile, resetState, setRecentFiles, setWorking, simpleMode, trashProjectWithSource, whenProjectSaved]);

  const askForCleanupChoices = useCallback(async ({ saveOnly = false, afterExport = false }: { saveOnly?: boolean, afterExport?: boolean } = {}) => {
    // Asked after an export, its box decides for the original (see shouldRecycleOriginalAfterExport), so with the Export
    // switch on it starts ticked.
    const tickedForSwitch = afterExport && trashSourceAfterExport;
    const trashResponse = await openCleanupFilesDialog({
      ...cleanupChoices,
      // An unattended "move the original after each export" is the Export switch; show it as such.
      ...(cleanupChoices.cleanupAfterExport && !cleanupChoices.askForCleanup ? { trashSourceFile: trashSourceAfterExport } : {}),
      ...(tickedForSwitch ? { trashSourceFile: true } : {}),
    }, { saveOnly });
    if (trashResponse != null) {
      const unattended = trashResponse.cleanupAfterExport && !trashResponse.askForCleanup;
      const stored: CleanupChoicesType = cleanupChoices;
      // Store for next time, if not canceled (a tick that was only the switch's isn't kept as a choice of its own)...
      setCleanupChoices(tickedForSwitch && !unattended && trashResponse.trashSourceFile ? { ...trashResponse, trashSourceFile: stored.trashSourceFile === true } : trashResponse);
      // ...and choosing it there (unattended) turns the switch on or off, so both always agree.
      if (unattended) setTrashSourceAfterExport(trashResponse.trashSourceFile === true);
    }
    return trashResponse;
  }, [cleanupChoices, openCleanupFilesDialog, setCleanupChoices, setTrashSourceAfterExport, trashSourceAfterExport]);

  // Settings > Export > Clean up files > "Choose…" only picks what happens later, so its dialog saves instead of cleaning up.
  const changeCleanupChoices = useCallback(() => askForCleanupChoices({ saveOnly: true }), [askForCleanupChoices]);

  const cleanupFilesDialog = useCallback(async () => {
    if (!isFileOpened || workingRef.current) return;

    try {
      const newCleanupChoices = cleanupChoices.askForCleanup
        ? await askForCleanupChoices()
        : cleanupChoices;
      // only if not canceled
      if (newCleanupChoices != null) await cleanupFiles(newCleanupChoices);
    } finally {
      setWorking(undefined);
    }
  }, [
    askForCleanupChoices,
    cleanupChoices,
    cleanupFiles,
    isFileOpened,
    setWorking,
    workingRef,
  ]);

  const closeExportConfirm = useCallback(() => {
    setExportConfirmOpen(false);
    setEditedBatch(undefined);
  }, []);

  const willMerge = segmentsToExport.length > 1 && autoMerge;
  const keptUndecodableSounds = useMemo(() => getKeptUndecodableSounds({ copyFileStreams, allFilesMeta }), [allFilesMeta, copyFileStreams]);
  /** The kept sounds this export can't have: FFmpeg can't decode them, and they can't be copied as they are either. */
  const getSoundsLeftOut = useCallback(async (isSizeLimited: boolean, signal?: AbortSignal) => {
    // Nearly always: nothing to ask.
    if (keptUndecodableSounds.length === 0) return [];
    const segments = getGuaranteedSegments(segmentsToExport, fileDuration);
    const isLeftOut = async (sound: UndecodableSound) => {
      if (soundOnlyExport || fileFormat == null) return true;
      const copied = isSoundCopied({ sound, segments, fileFormat: allFilesMeta[sound.path]?.format, paramsByStreamId, isSizeLimited, drawsOnPicture: exportNeedsPicture, willMerge, mixesSounds: hasExportSounds, outputPlaybackRate });
      return !copied || !(await canFormatHoldSound({ filePath: sound.path, stream: sound.stream, outFormat: fileFormat, signal }));
    };
    const leftOut = await Promise.all(keptUndecodableSounds.map((sound) => isLeftOut(sound)));
    return keptUndecodableSounds.filter((_sound, index) => leftOut[index]);
  }, [allFilesMeta, exportNeedsPicture, fileDuration, fileFormat, hasExportSounds, keptUndecodableSounds, outputPlaybackRate, paramsByStreamId, segmentsToExport, soundOnlyExport, willMerge]);
  const getSoundsLeftOutNote = useCallback((leftOut: readonly UndecodableSound[]) => {
    // Every clip muted: there's no sound to miss.
    if (leftOut.length === 0 || (segmentsToExport.length > 0 && segmentsToExport.every(({ audioMuted }) => audioMuted))) return undefined;
    return leftOut.some(({ path, stream }) => path === filePath && !isSpareSound(stream, mainStreams))
      ? t("This recording's sound can't be kept in this export.")
      : t("One of the sounds can't be kept in this export.");
  }, [filePath, mainStreams, segmentsToExport, t]);
  // The same, said in the export options before anything is made.
  const [soundsLeftOutNote, setSoundsLeftOutNote] = useState<string>();
  useEffect(() => {
    if (!exportConfirmOpen) return undefined;
    let current = true;
    getSoundsLeftOut(isSizeLimitedExport).then((leftOut) => { if (current) setSoundsLeftOutNote(getSoundsLeftOutNote(leftOut)); });
    return () => { current = false; };
  }, [exportConfirmOpen, getSoundsLeftOut, getSoundsLeftOutNote, isSizeLimitedExport]);
  /**
   * What a sound file is made as. Its one sound copied as it is in Original quality when nothing about it changes; else
   * every kept sound mixed and encoded: an MP3 sized to fit (Fit a file size; the one sound file Discord plays in the
   * chat), or AAC.
   */
  const getSoundOnlyPlan = useCallback(({ isSizeLimited, sizeMb }: { isSizeLimited: boolean, sizeMb: number }) => {
    const tracks = getKeptAudioTracks();
    const single = tracks.length === 1 && tracks[0]!.added == null ? sizeLimitedAudioTracks[0] : undefined;
    // No clip made: the whole recording, as the cut does.
    const segments: (Pick<SegmentToExport, 'start' | 'end'> & Partial<SegmentToExport>)[] = getGuaranteedSegments(segmentsToExport, fileDuration);
    const copyable = !isSizeLimited && !willMerge && single != null && isNeutralAudioGain(tracks[0]!.gainDb)
      && segments.every((segment) => getSegmentPlaybackRate(segment, outputPlaybackRate) === 1 && !isClipVolumeChanged(segment)
        && streamReachesTime({ stream: single, format: mainFileFormat, end: segment.end }));
    if (copyable) return { copy: true, encodeArgs: [], tooSmall: false, ...getSoundOnlyCopyFormat(single.codec_name) };
    if (isSizeLimited) {
      // One bitrate for every file: joined, the whole has to fit; apart, the longest clip.
      const durations = segments.map((segment) => getSegmentOutputDuration(segment, outputPlaybackRate));
      const mp3 = getSizeLimitedMp3Settings({ sizeMb, durationSeconds: willMerge ? durations.reduce((a, b) => a + b, 0) : Math.max(0, ...durations) });
      return { copy: false, encodeArgs: ['-c:a', 'libmp3lame', '-b:a', `${mp3?.kbps ?? 8}k`, ...(mp3?.args ?? [])], tooSmall: mp3 == null, format: 'mp3', ext: 'mp3' };
    }
    return { copy: false, encodeArgs: ['-c:a', 'aac', '-b:a', '256k'], tooSmall: false, format: 'ipod', ext: 'm4a' };
  }, [fileDuration, getKeptAudioTracks, mainFileFormat, outputPlaybackRate, segmentsToExport, sizeLimitedAudioTracks, willMerge]);
  // Shown in the export options' Format row.
  const soundOnlyFileType = soundOnlyExport ? getSoundOnlyPlan({ isSizeLimited: isSizeLimitedExport, sizeMb: sizeLimitMb }).ext.toUpperCase() : undefined;

  interface SizeLimitedResultSummary {
    requestedLimitLabel: string;
    createdCount: number;
    skippedCount: number;
    largestCreatedSizeLabel?: string | undefined;
    singleCreatedSizeLabel?: string | undefined;
  }

  interface SizeLimitedInternalNameItem {
    suffixLabel: string;
  }

  const formatSizeLimitedMbValue = useCallback(
    (sizeMb: number) => new Intl.NumberFormat(undefined, {
      minimumFractionDigits: 0,
      maximumFractionDigits: 2,
    }).format(sizeMb),
    [],
  );

  const formatRequestedSizeLimit = useCallback(
    (targetMb: number) => i18n.t('{{size}} MB', { size: formatSizeLimitedMbValue(targetMb) }),
    [formatSizeLimitedMbValue],
  );

  const formatSizeLimitedBytes = useCallback(
    (sizeBytes: number) => i18n.t('{{size}} MB', {
      size: formatSizeLimitedMbValue(sizeBytes / bytesPerMb),
    }),
    [formatSizeLimitedMbValue],
  );

  const formatSizeLimitedJobStageText = useCallback(
    ({ jobIndex, totalJobs, clipCount, joinedClipCount, metadata }: {
      jobIndex: number;
      totalJobs: number;
      clipCount: number;
      joinedClipCount: number;
      metadata: SizeLimitedProgressMetadata | undefined;
    }) => formatSizeLimitedProgressText({
      jobIndex,
      totalJobs,
      clipCount,
      joinedClipCount,
      metadata,
      simpleMode,
      t: (key, options) => i18n.t(key, options),
    }),
    [simpleMode],
  );

  const sanitizeSizeLimitedNamePart = useCallback(
    (value: string) => {
      const trimmed = value.trim();
      if (trimmed.length === 0) return '';
      return safeOutputFileName ? filenamify(trimmed) : trimmed;
    },
    [safeOutputFileName],
  );

  const sizeLimitedSourceBaseName = useMemo(
    () => exportBaseName,
    [exportBaseName],
  );

  const getSizeLimitedSeparateSuffixLabelForSegment = useCallback(
    (segment: SegmentToExport, index: number) => getSizeLimitedSeparateSuffixLabel({
      segmentName: segment.name,
      index,
      totalSegments: sizeLimitedSegmentsForExport.length,
      safeOutputFileName,
    }),
    [safeOutputFileName, sizeLimitedSegmentsForExport.length],
  );

  const buildSizeLimitedAutoFileNames = useCallback(
    (items: SizeLimitedAutoNameItem[]) => {
      if (sizeLimitedSourceBaseName == null) return [];

      return buildSizeLimitedAutoFileNamesRaw({
        sourceBaseName: sizeLimitedSourceBaseName,
        controlMode: sizeLimitControlMode,
        preset: sizeLimitPreset,
        safeOutputFileName,
        items,
      });
    },
    [
      safeOutputFileName,
      sizeLimitControlMode,
      sizeLimitPreset,
      sizeLimitedSourceBaseName,
    ],
  );

  const getSizeLimitedAutoNameProblems = useCallback(
    (fileNames: string[]) => {
      if (filePath == null || outputDir == null) return { error: undefined };
      return getOutputFileNameProblems({
        fileNames,
        filePath,
        outputDir,
        safeOutputFileName,
      });
    },
    [filePath, outputDir, safeOutputFileName],
  );

  const buildSizeLimitedInternalFileNames = useCallback(
    (items: SizeLimitedInternalNameItem[]) => {
      if (sizeLimitedSourceBaseName == null) return [];

      const reservedFileNames = createReservedFileNames();
      const sourceBaseName = sanitizeSizeLimitedNamePart(
        sizeLimitedSourceBaseName,
      );

      return items.map(({ suffixLabel }) => {
        const stem = [
          sourceBaseName,
          sanitizeSizeLimitedNamePart(suffixLabel),
          'clippress-export',
        ]
          .filter((part) => part.length > 0)
          .join(' ')
          .trim();
        let fileName = `${stem}.mp4`;
        let disambiguator = 2;
        while (reservedFileNames.has(fileName)) {
          fileName = `${stem}-${disambiguator}.mp4`;
          disambiguator += 1;
        }
        reservedFileNames.add(fileName);
        return fileName;
      });
    },
    [sanitizeSizeLimitedNamePart, sizeLimitedSourceBaseName],
  );

  const generateSizeLimitedAutoCutFileNames = useCallback(async () => {
    const fileNames = buildSizeLimitedAutoFileNames(
      sizeLimitedSegmentsForExport.map((segment, index) => ({
        sizeLabel: sizeLimitedFinalSizePlaceholder,
        suffixLabel: getSizeLimitedSeparateSuffixLabelForSegment(
          segment,
          index,
        ),
        clipName: simpleMode ? segment.name : undefined,
      })),
    );

    return {
      fileNames,
      problems: getSizeLimitedAutoNameProblems(fileNames),
    } satisfies GeneratedOutFileNames;
  }, [
    simpleMode,
    buildSizeLimitedAutoFileNames,
    getSizeLimitedAutoNameProblems,
    getSizeLimitedSeparateSuffixLabelForSegment,
    sizeLimitedSegmentsForExport,
  ]);

  const generateSizeLimitedAutoCutMergedFileNames = useCallback(async () => {
    const fileNames = buildSizeLimitedAutoFileNames([
      {
        sizeLabel: sizeLimitedFinalSizePlaceholder,
        suffixLabel: getSizeLimitedMergedSuffixLabel({
          hasSeparateOutputs: !autoDeleteMergedSegments,
        }),
      },
    ]);

    return {
      fileNames,
      problems: getSizeLimitedAutoNameProblems(fileNames),
    } satisfies GeneratedOutFileNames;
  }, [
    autoDeleteMergedSegments,
    buildSizeLimitedAutoFileNames,
    getSizeLimitedAutoNameProblems,
  ]);

  // A sound file's names: the export's own, with the sound's extension (Fit a file size's auto names stamp a video's size,
  // so a sound file is named as Original quality names it).
  const withSoundFileExt = useCallback((fileNames: string[], ext: string) => fileNames.map((name) => `${name.replace(/\.[^./\\]+$/, '')}.${ext}`), []);
  const soundOnlyNames = useMemo(() => {
    const ext = soundOnlyFileType?.toLowerCase();
    const swap = <T extends unknown[]>(generate: (...args: T) => Promise<GeneratedOutFileNames>) => (ext == null ? generate : async (...args: T) => {
      const generated = await generate(...args);
      return { ...generated, fileNames: withSoundFileExt(generated.fileNames, ext) };
    });
    return {
      cut: swap(generateCutFileNames),
      merged: swap(generateCutMergedFileNames),
      custom: swap(generateSizeLimitedCustomCutFileNames),
      customMerged: swap(generateSizeLimitedCustomCutMergedFileNames),
      auto: ext == null ? generateSizeLimitedAutoCutFileNames : swap(async () => generateCutFileNames(cutFileTemplateOrDefault)),
      autoMerged: ext == null ? generateSizeLimitedAutoCutMergedFileNames : swap(async () => generateCutMergedFileNames(cutMergedFileTemplateOrDefault)),
    };
  }, [cutFileTemplateOrDefault, cutMergedFileTemplateOrDefault, generateCutFileNames, generateCutMergedFileNames, generateSizeLimitedAutoCutFileNames, generateSizeLimitedAutoCutMergedFileNames, generateSizeLimitedCustomCutFileNames, generateSizeLimitedCustomCutMergedFileNames, soundOnlyFileType, withSoundFileExt]);

  const maybeRenameSizeLimitedOutputs = useCallback(
    async ({
      results,
      shouldDecorateSeparateOutputs,
      shouldDecorateMergedOutput,
      controlMode,
      preset,
    }: {
      results: SizeLimitedExecutionResult[];
      shouldDecorateSeparateOutputs: boolean;
      shouldDecorateMergedOutput: boolean;
      // The export's own, which a quick export preset sets instead of the sheet's.
      controlMode: SizeLimitControlMode;
      preset: SizeLimitPreset;
    }) => {
      if (filePath == null || sizeLimitedSourceBaseName == null) return { results, warnings: [] as string[] };

      const updatedResults = [...results];
      const renameWarnings = new Set<string>();
      const reservedFileNames = createReservedFileNames();

      interface RenameCandidate {
        resultIndex: number;
        currentPath: string;
        sizeLabel: number;
        suffixLabel: string;
        clipName?: string | undefined;
        original: boolean;
      }

      const candidates: RenameCandidate[] = [];

      if (shouldDecorateSeparateOutputs) {
        for (const [index, segment] of sizeLimitedSegmentsForExport.entries()) {
          const result = updatedResults[index];
          if (result != null && result.created) {
            candidates.push({
              resultIndex: index,
              currentPath: result.path,
              sizeLabel: result.size,
              suffixLabel: getSizeLimitedSeparateSuffixLabelForSegment(
                segment,
                index,
              ),
              // The simple editor names a clip's file after it ("Adil.mp4").
              clipName: simpleMode ? segment.name : undefined,
              original: result.copied === true,
            });
          }
        }
      }

      if (shouldDecorateMergedOutput && willMerge) {
        const mergedResultIndex = updatedResults.length - 1;
        const mergedResult = updatedResults[mergedResultIndex];
        if (mergedResult != null && mergedResult.created) {
          candidates.push({
            resultIndex: mergedResultIndex,
            currentPath: mergedResult.path,
            sizeLabel: mergedResult.size,
            suffixLabel: getSizeLimitedMergedSuffixLabel({
              hasSeparateOutputs: shouldDecorateSeparateOutputs,
            }),
            original: mergedResult.copied === true,
          });
        }
      }

      for (const candidate of candidates) {
        // A file named after its clip ("Intro.mp4") never replaces one already there, whatever the overwrite setting:
        // that name may well be another file of the user's. It gets a number instead.
        const keepExisting = !enableOverwriteOutput || (candidate.clipName ?? '').trim() !== '';
        try {
          let targetFileName = findAvailableSizeLimitedAutoFileName({
            sourceBaseName: sizeLimitedSourceBaseName,
            controlMode,
            preset,
            safeOutputFileName,
            item: {
              sizeLabel: candidate.sizeLabel,
              suffixLabel: candidate.suffixLabel,
              clipName: candidate.clipName,
              original: candidate.original,
            },
            isReserved: (fileName) => reservedFileNames.has(fileName),
          });

          let targetPath = getOutPath({
            customOutDir,
            filePath,
            fileName: targetFileName,
          });
          // A name that's taken moves on to the next number; so does one that is a file this export reads (an added
          // sound may be an earlier export of this very clip).
          while (
            targetPath != null
          && targetPath !== candidate.currentPath
          && (isSourcePath(targetPath, exportProtectedPaths) || (keepExisting && await mainApi.pathExists(targetPath)))
          ) {
            reservedFileNames.add(targetFileName);
            targetFileName = findAvailableSizeLimitedAutoFileName({
              sourceBaseName: sizeLimitedSourceBaseName,
              controlMode,
              preset,
              safeOutputFileName,
              item: {
                sizeLabel: candidate.sizeLabel,
                suffixLabel: candidate.suffixLabel,
                clipName: candidate.clipName,
                original: candidate.original,
              },
              isReserved: (fileName) => reservedFileNames.has(fileName),
            });
            targetPath = getOutPath({
              customOutDir,
              filePath,
              fileName: targetFileName,
            });
          }

          reservedFileNames.add(targetFileName);
          // This pass renames a finished export to its final, size-stamped name, and is
          // allowed to replace an existing output. Refuse source destinations here too.
          const targetIsSourceFile = isSourcePath(targetPath, exportProtectedPaths);
          if (targetIsSourceFile) {
            console.warn('Skipping final rename that would target a source file', targetPath);
          }
          if (!targetIsSourceFile && targetPath != null && targetPath !== candidate.currentPath) {
            await assertOutPathsNotSource({ outPaths: [targetPath], protectedPaths: exportProtectedPaths, message: i18n.t('Output name would replace a source file') });
            if (keepExisting && await mainApi.pathExists(targetPath)) throw new Error('Output file already exists');
            await moveExportWithRetry(candidate.currentPath, targetPath, !keepExisting);
            const result = updatedResults[candidate.resultIndex];
            if (result != null) {
              updatedResults[candidate.resultIndex] = {
                ...result,
                path: targetPath,
              };
            }
          }
        } catch (error) {
          console.warn(
            'Failed to apply cleaner size-limited file name',
            candidate.currentPath,
            error,
          );
          renameWarnings.add(
            i18n.t(
              "ClipPress kept one exported file's original name because the cleaner final name could not be applied.",
            ),
          );
        }
      }

      return { results: updatedResults, warnings: [...renameWarnings] };
    },
    [
      simpleMode,
      customOutDir,
      enableOverwriteOutput,
      exportProtectedPaths,
      filePath,
      getSizeLimitedSeparateSuffixLabelForSegment,
      safeOutputFileName,
      sizeLimitedSegmentsForExport,
      sizeLimitedSourceBaseName,
      willMerge,
    ],
  );

  const buildSizeLimitedResultSummary = useCallback(
    (results: SizeLimitedExecutionResult[], requestedTargetSizeMb: number) => {
      const createdResults = results.filter((result) => result.created);
      const singleCreatedResult = createdResults.length === 1
        ? createdResults.find(() => true)
        : undefined;
      const skippedCount = results.length - createdResults.length;
      const largestResult = [...createdResults].sort(
        (a, b) => b.size - a.size,
      )[0];

      return {
        requestedLimitLabel: formatRequestedSizeLimit(requestedTargetSizeMb),
        createdCount: createdResults.length,
        skippedCount,
        largestCreatedSizeLabel:
          largestResult != null
            ? formatSizeLimitedBytes(largestResult.size)
            : undefined,
        singleCreatedSizeLabel:
          singleCreatedResult != null
            ? formatSizeLimitedBytes(singleCreatedResult.size)
            : undefined,
      } satisfies SizeLimitedResultSummary;
    },
    [formatRequestedSizeLimit, formatSizeLimitedBytes],
  );

  const appendSizeLimitedResultNotices = useCallback(
    (
      results: SizeLimitedExecutionResult[],
      notices: Set<string>,
      warnings: Set<string>,
      /** "Use the GPU" off: a preset on the CPU says so, rather than blaming the graphics card. */
      gpuSwitchedOff: boolean,
    ) => {
      if (results.length === 0) return;

      const createdResults = results.filter((result) => result.created);
      const skippedCount = results.length - createdResults.length;

      // The encode succeeded for these; only a step after it went wrong. Reported as a
      // warning on a successful export rather than failing the whole export.
      for (const result of results) {
        if (result.postProcessingWarning != null) warnings.add(i18n.t(result.postProcessingWarning));
      }

      if (skippedCount > 0) {
        notices.add(
          i18n.t(
            'Overwrite is off, so {{count}} existing output files were kept.',
            { count: skippedCount },
          ),
        );
      }

      const uniqueStrategies = new Map(
        createdResults.map((result) => [
          `${result.strategy.id}:${result.strategy.fallbackReason ?? 'none'}`,
          result.strategy,
        ]),
      );
      for (const strategy of uniqueStrategies.values()) addSizeLimitedStrategyNotes({ strategy, notices, warnings, gpuSwitchedOff });
    },
    [],
  );

  /**
   * Turns generated file names into destination paths, repairing any that would land on
   * the source file and then asserting the result.
   *
   * Every export path funnels through here, so "we never write over the file we are
   * reading" holds regardless of which naming scheme produced the names, and a bug in one
   * naming scheme cannot reach the filesystem.
   */
  const resolveSafeOutPaths = useCallback(
    async (fileNames: readonly string[], notices: Set<string>) => {
      invariant(filePath != null && outputDir != null);

      const { fileNames: safeFileNames, adjustments } = makeSafeOutFileNames({
        fileNames,
        outputDir,
        protectedPaths: exportProtectedPaths,
      });

      addSourceSafetyNotice(adjustments, notices);

      const outPaths = safeFileNames.map((fileName) => {
        const outPath = getOutPath({ customOutDir, filePath, fileName });
        invariant(outPath != null);
        return outPath;
      });

      await assertOutPathsNotSource({
        outPaths,
        protectedPaths: exportProtectedPaths,
        message: i18n.t('ClipPress will not export onto the file it is reading from. Choose a different output name or folder.'),
      });

      return { fileNames: safeFileNames, outPaths };
    },
    [customOutDir, exportProtectedPaths, filePath, outputDir],
  );

  /** Exports with the sheet's settings, or a quick export preset's quality (see quickExport). */
  // The failed export's Try again (its card opens from inside the export).
  const onExportConfirmRef = useRef<(quickExport?: QuickExport) => Promise<void>>();
  const onExportConfirm = useCallback(async (quickExport?: QuickExport) => {
    invariant(filePath != null && outputDir != null);
    emitEvent({ eventName: 'export-start', path: filePath });
    // The result offers to copy the video: the copy helper starts now, so that copy is instant.
    mainApi.warmCopyHelper().catch((err: unknown) => console.warn('Unable to start the copy helper', err));
    // A name taken in the output folder; an error other than "not there" stops the export instead of risking a file.
    const isOutputNameTaken = async (name: string) => {
      try {
        await lstat(pathJoin(outputDir, name));
        return true;
      } catch (err) {
        if (err instanceof Error && 'code' in err && err.code === 'ENOENT') return false;
        throw err;
      }
    };
    // A file named after its clip (the simple editor) never replaces one already in the folder: it gets a number.
    const keepClipNamesFree = async (fileNames: string[]) => {
      if (!simpleMode || cutFileTemplate != null) return fileNames;
      const assigned = new Set<string>();
      const free: string[] = [];
      for (const [index, fileName] of fileNames.entries()) {
        const named = (segmentsToExport[index]?.name ?? '') !== '';
        // eslint-disable-next-line no-await-in-loop
        const name = named ? await findFreeFileName(fileName, async (candidate) => assigned.has(candidate.toLowerCase()) || isOutputNameTaken(candidate)) : fileName;
        assigned.add(name.toLowerCase());
        free.push(name);
      }
      return free;
    };
    // The clip files a merged-only export has written, deleted again if it fails or is cancelled before the merge.
    const mergePartsWritten: string[] = [];
    const onMergePartWritten = (path: string) => { mergePartsWritten.push(path); };
    // Written files whose added sounds and muted parts aren't in yet: they'd look finished, so they go if the export stops.
    const waitingForSounds = new Set<string>();
    const onFileWritten = (path: string) => { if (hasExportSounds) waitingForSounds.add(path); };
    // Finished clips that get no sound stay whatever happens to the others.
    const clipsWithSounds = getClipsWithSounds(segmentsToExport);
    const onClipFileWritten = (path: string, index: number) => {
      if (clipsWithSounds[index] !== false) onFileWritten(path);
      if (willMerge && autoDeleteMergedSegments) onMergePartWritten(path);
    };
    // With Overwrite off, a clip file already there is kept rather than written, but it may be an earlier export with
    // other edits: the merge gets a fresh cut of that clip instead, on a free name, deleted again after the merge.
    // That name is never the merged file's own.
    const getMergeInputs = async (outFiles: ExportedFile[], cutFileNames: string[], mergedOutFilePath: string, cutAgain: (segments: typeof segmentsToExport, fileNames: string[]) => Promise<ExportedFile[]>) => {
      const skipped = outFiles.flatMap((file, index) => (file.created ? [] : [index]));
      if (skipped.length === 0) return { parts: outFiles, freshParts: [] };
      const isMergedName = (name: string) => pathJoin(outputDir, name).toLowerCase() === pathJoin(mergedOutFilePath).toLowerCase();
      const partNames = await getMergePartNames(skipped.map((index) => cutFileNames[index]!), async (name) => isMergedName(name) || isOutputNameTaken(name));
      const freshParts = await cutAgain(skipped.map((index) => segmentsToExport[index]!), partNames);
      return { parts: outFiles.map((file, index) => freshParts[skipped.indexOf(index)] ?? file), freshParts };
    };
    // Cancel stops the FFmpeg running then; between steps it's caught here, so the next step doesn't start.
    const exportAbort = new AbortController();
    // The card shows the export's phase (its strip of the clips while there is one); the simple editor titles it with a
    // playful line (Working.tsx), advanced mode with the plain step.
    const setExportWorking = ({ phase, ...state }: { text: string, detailText?: string | undefined, phase?: ExportPhase | undefined }) => (
      setWorking({ ...state, phase, abortController: exportAbort })
    );

    const quality = resolveExportQuality({
      isSizeLimited: isSizeLimitedExport,
      sizeLimitMb,
      controlMode: sizeLimitControlMode,
      preset: sizeLimitPreset,
      transform: effectiveSizeLimitedTransformSettings,
    }, quickExport?.quality);
    // A quick export says which one it is above the progress, e.g. "Discord · 10 MB · Clip 1 of 2".
    const withQuickExportLabel = (detailText: string | undefined) => (
      quickExport == null ? detailText : [quickExport.label, ...(detailText != null ? [detailText] : [])].join(' · ')
    );

    if (!quality.isSizeLimited && numStreamsToCopy === 0) {
      errorToast(i18n.t('No tracks selected for export'));
      return;
    }

    if (haveInvalidSegs) {
      errorToast(i18n.t('Start time must be before end time'));
      return;
    }

    setStreamsSelectorShown(false);
    setExportConfirmOpen(false);

    if (workingRef.current) return;
    try {
      setExportWorking({ text: i18n.t('Exporting'), detailText: withQuickExportLabel(undefined), phase: 'starting' });
      // Checked again before the original is recycled, so a file that changed meanwhile is never touched.
      const sourceIdentity = await identifyFile(filePath);

      const soundsLeftOut = await getSoundsLeftOut(quality.isSizeLimited, exportAbort.signal);
      const soundsLeftOutWarning = getSoundsLeftOutNote(soundsLeftOut);
      const exportedFileStreams = withoutSounds(copyFileStreams, soundsLeftOut);
      if (!quality.isSizeLimited && !soundOnlyExport && exportedFileStreams.every(({ streamIds }) => streamIds.length === 0)) {
        throw new UserFacingError(i18n.t("This recording's sound can't be exported on its own."));
      }

      if (
        isChaptersOnlyExport({ segmentsToChaptersOnly, isSizeLimited: quality.isSizeLimited })
        && (hasSegmentSpeedChanges || hasSegmentCropChanges || hasSegmentVolumeChanges)
      ) {
        throw new UserFacingError(i18n.t('Choose a clip export mode to apply speed, crop and volume changes. Chapters-only export keeps the original video.'));
      }
      // Advanced mode: an added sound or a muted part would land in the wrong place in the whole recording.
      if (!simpleMode && hasExportSounds && isChaptersOnlyExport({ segmentsToChaptersOnly, isSizeLimited: quality.isSizeLimited })) {
        throw new UserFacingError(i18n.t('Choose a clip export mode to keep the added sounds and muted parts. Chapters-only export keeps the original video.'));
      }

      // With every picture left out, both qualities make a sound file (the plain cut below).
      if (quality.isSizeLimited && !soundOnlyExport) {
        const notices = new Set<string>();
        const warnings = new Set<string>(soundsLeftOutWarning != null ? [soundsLeftOutWarning] : []);
        const useAutoSeparateNaming = sizeLimitSeparateNamingMode === 'auto';
        const useAutoMergedNaming = sizeLimitMergedNamingMode === 'auto';

        const {
          videoStream: sizeLimitedVideoStream,
          audioStream: sizeLimitedAudioStream,
        } = sizeLimitedStreams;
        if (sizeLimitedVideoStream == null) {
          throw new UserFacingError(
            i18n.t('Size-limited export currently requires a video track.'),
          );
        }

        // Advanced mode's reminder; the simple editor's result keeps to what matters.
        if (!exportConfirmEnabled && !simpleMode) {
          notices.add(
            i18n.t(
              'Export options are not shown. You can enable the export sheet again in Settings.',
            ),
          );
        }

        const fittedClipsWithSounds = getClipsWithSounds(sizeLimitedSegmentsForExport);
        const results: SizeLimitedExecutionResult[] = [];
        const shouldProduceSeparateOutputs = !willMerge || !autoDeleteMergedSegments;
        const totalJobs = (shouldProduceSeparateOutputs
          ? sizeLimitedSegmentsForExport.length
          : 0) + (willMerge ? 1 : 0);
        const clipCount = shouldProduceSeparateOutputs ? sizeLimitedSegmentsForExport.length : 0;
        const joinedClipCount = willMerge ? sizeLimitedSegmentsForExport.length : 0;
        // The title says what it's doing: fitting to the size, or why it tries again.
        const getStageTitle = (metadata: SizeLimitedProgressMetadata | undefined) => getSizeLimitedStageTitle({
          metadata,
          sizeText: formatRequestedSizeLimit(quality.sizeLimitMb),
          t: (key, options) => i18n.t(key, options),
        });
        let currentWorkingText = i18n.t('Exporting');
        let currentWorkingDetailText: string | undefined;
        const updateWorkingState = ({
          metadata,
          detailText,
        }: {
          metadata: SizeLimitedProgressMetadata | undefined;
          detailText?: string | undefined;
        }) => {
          // The simple editor never says it's encoding again, not even in the window's title on the taskbar.
          const text = getStageTitle(simpleMode ? undefined : metadata);
          if (
            currentWorkingText === text
            && currentWorkingDetailText === detailText
          ) return;
          currentWorkingText = text;
          currentWorkingDetailText = detailText;
          setExportWorking({ text, detailText: withQuickExportLabel(detailText), phase: 'encoding' });
        };
        // A job's last tick (done) comes without its stage: keep the stage it was at.
        const lastStages = new Map<number, SizeLimitedProgressMetadata>();
        // How far each job is (0 to 1), and the jobs being made now: clips can be made a few at a time.
        const jobProgresses = new Map<number, number>();
        const runningJobs = new Set<number>();
        // The simple editor's strip only moves forward, a second encode included (exportProgress.ts). Advanced mode
        // shows each attempt's own progress, as its counters say which attempt it is.
        const forwardJobProgress = new Map<number, ReturnType<typeof createForwardJobProgress>>();
        const updateJobProgress = ({
          jobIndex,
          jobProgress,
          metadata: reported,
        }: {
          jobIndex: number;
          jobProgress: number;
          metadata?: SizeLimitedProgressMetadata | undefined;
        }) => {
          const safeTotalJobs = Math.max(totalJobs, 1);
          let shownJobProgress = jobProgress;
          if (simpleMode) {
            const forward = forwardJobProgress.get(jobIndex) ?? createForwardJobProgress();
            forwardJobProgress.set(jobIndex, forward);
            shownJobProgress = forward(jobProgress, reported?.attemptNumber);
          }
          // A job after others counts them as done (a job that was skipped reports nothing).
          for (let earlier = 0; earlier < jobIndex; earlier += 1) if (!runningJobs.has(earlier) && !jobProgresses.has(earlier)) jobProgresses.set(earlier, 1);
          jobProgresses.set(jobIndex, shownJobProgress);
          setProgress(sum([...jobProgresses.values()]) / safeTotalJobs);
          if (reported != null) lastStages.set(jobIndex, reported);
          // The words are the earliest job's still being made.
          if ([...runningJobs].some((running) => running < jobIndex)) return;
          const metadata = reported ?? lastStages.get(jobIndex);
          updateWorkingState({
            metadata,
            detailText: formatSizeLimitedJobStageText({ jobIndex, totalJobs, clipCount, joinedClipCount, metadata }),
          });
        };

        if (shouldProduceSeparateOutputs) {
          const generatedCutFileNames = useAutoSeparateNaming
            ? buildSizeLimitedInternalFileNames(
              sizeLimitedSegmentsForExport.map((segment, index) => ({
                suffixLabel: getSizeLimitedSeparateSuffixLabelForSegment(
                  segment,
                  index,
                ),
              })),
            )
            : await (async () => {
              const generated = await generateSizeLimitedCustomCutFileNames(
                sizeLimitedCutFileTemplateOrDefault,
              );
              if (generated.problems.error != null) {
                warnings.add(generated.problems.error);
                warnings.add(t('Fell back to default output file name'));
              }
              return generated.fileNames;
            })();

          const { outPaths: cutOutPaths } = await resolveSafeOutPaths(generatedCutFileNames, notices);

          const exportClip = async (index: number, sideBySide: boolean, signal: AbortSignal) => {
            const segment = sizeLimitedSegmentsForExport[index];
            const outPath = cutOutPaths[index];
            invariant(segment != null && outPath != null);
            runningJobs.add(index);
            if (![...runningJobs].some((running) => running < index)) {
              updateWorkingState({
                metadata: undefined,
                detailText: formatSizeLimitedJobStageText({ jobIndex: index, totalJobs, clipCount, joinedClipCount, metadata: undefined }),
              });
            }
            try {
              const result = await exportSizeLimitedSegment({
                filePath,
                signal,
                sideBySide,
                readStart: hasExportSounds,
                gpuAcceleration: exportGpuAcceleration,
                outPath,
                segment,
                sourceDuration: fileDuration,
                targetSizeMb: quality.sizeLimitMb - (sizeLimitedAudioStream == null ? getAddedSoundsRoomMb(sizeLimitedSegmentsForExport, index, quality.sizeLimitMb) : 0),
                controlMode: quality.controlMode,
                preset: quality.preset,
                videoFormat: sizeLimitVideoFormat,
                resolution: quality.transform.resolution,
                fps: quality.transform.fps,
                advancedEncoder: sizeLimitAdvancedEncoder,
                advancedTwoPass: sizeLimitAdvancedTwoPass,
                advancedAv1CpuPreset: sizeLimitAdvancedAv1CpuPreset,
                advancedAv1NvencPreset: sizeLimitAdvancedAv1NvencPreset,
                advancedH264CpuPreset: sizeLimitAdvancedH264CpuPreset,
                advancedH264NvencPreset: sizeLimitAdvancedH264NvencPreset,
                advancedHevcCpuPreset: sizeLimitAdvancedHevcCpuPreset,
                advancedHevcNvencPreset: sizeLimitAdvancedHevcNvencPreset,
                videoStream: sizeLimitedVideoStream,
                audioStream: sizeLimitedAudioStream,
                enableOverwriteOutput,
                ffmpegExperimental,
                treatInputFileModifiedTimeAsStart,
                treatOutputFileModifiedTimeAsStart,
                outputPlaybackRate,
                sourceFps: sizeLimitedSourceFps,
                sourceRotation: effectiveRotation,
                rotation: isRotationSet ? effectiveRotation : undefined,
                appendFfmpegCommandLog,
                audioGainDb: combineAudioGain(sizeLimitedAudioGainDb, segment),
                mixedAudioTracks: getMixedAudioTracks(segment),
                addedAudioFiles: sizeLimitedAddedAudio.files,
                overlayClips: hasOverlayClips ? overlayClips : undefined,
                overlayVideoWidth: sizeLimitedVideoStream.width,
                overlayVideoHeight: sizeLimitedVideoStream.height,
                onProgress: (jobProgress, metadata) => updateJobProgress({ jobIndex: index, jobProgress, metadata }),
              });
              jobProgresses.set(index, 1);
              if (result.created && fittedClipsWithSounds[index] !== false) onFileWritten(result.path);
              return result;
            } finally {
              runningJobs.delete(index);
            }
          };

          // One clip, then the rest a few at a time once the GPU is seen to make them (clipsSideBySide.ts).
          const clipResults: (SizeLimitedExecutionResult | undefined)[] = [];
          try {
            await makeClipsAFewAtATime({
              count: sizeLimitedSegmentsForExport.length,
              atOnce: gpuClipsAtOnce,
              signal: exportAbort.signal,
              makeClip: exportClip,
              isProof: wasEncodedOnGpu,
              getProofKey: async () => getSideBySideProofKey({
                gpuAcceleration: exportGpuAcceleration,
                videoStream: sizeLimitedVideoStream,
                settings: [quality, sizeLimitVideoFormat, sizeLimitAdvancedEncoder, sizeLimitAdvancedTwoPass, sizeLimitAdvancedAv1CpuPreset, sizeLimitAdvancedAv1NvencPreset, sizeLimitAdvancedH264CpuPreset, sizeLimitAdvancedH264NvencPreset, sizeLimitAdvancedHevcCpuPreset, sizeLimitAdvancedHevcNvencPreset],
                signal: exportAbort.signal,
              }),
              results: clipResults,
            });
          } finally {
            results.push(...clipResults.filter((result) => result != null));
          }
        }

        let mergedOutFilePath: string | undefined;
        if (willMerge) {
          exportAbort.signal.throwIfAborted();
          const mergedJobIndex = shouldProduceSeparateOutputs
            ? sizeLimitedSegmentsForExport.length
            : 0;
          updateWorkingState({
            metadata: undefined,
            detailText: formatSizeLimitedJobStageText({ jobIndex: mergedJobIndex, totalJobs, clipCount, joinedClipCount, metadata: undefined }),
          });

          const generatedMergedFileNames = useAutoMergedNaming
            ? buildSizeLimitedInternalFileNames([
              {
                suffixLabel: getSizeLimitedMergedSuffixLabel({
                  hasSeparateOutputs: shouldProduceSeparateOutputs,
                }),
              },
            ])
            : await (async () => {
              const { fileNames, problems } = await generateSizeLimitedCustomCutMergedFileNames(
                sizeLimitedCutMergedFileTemplateOrDefault,
              );
              if (problems.error != null) {
                warnings.add(problems.error);
                warnings.add(t('Fell back to default output file name'));
              }
              return fileNames;
            })();

          const { outPaths: mergedOutPaths } = await resolveSafeOutPaths(generatedMergedFileNames, notices);
          [mergedOutFilePath] = mergedOutPaths;
          invariant(mergedOutFilePath != null);

          const mergedResult = await exportSizeLimitedMerge({
            filePath,
            signal: exportAbort.signal,
            gpuAcceleration: exportGpuAcceleration,
            outPath: mergedOutFilePath,
            segments: sizeLimitedSegmentsForExport,
            targetSizeMb: quality.sizeLimitMb - (sizeLimitedAudioStream == null ? getAddedSoundsRoomMb(sizeLimitedSegmentsForExport, undefined, quality.sizeLimitMb) : 0),
            controlMode: quality.controlMode,
            preset: quality.preset,
            videoFormat: sizeLimitVideoFormat,
            resolution: quality.transform.resolution,
            fps: quality.transform.fps,
            advancedEncoder: sizeLimitAdvancedEncoder,
            advancedTwoPass: sizeLimitAdvancedTwoPass,
            advancedAv1CpuPreset: sizeLimitAdvancedAv1CpuPreset,
            advancedAv1NvencPreset: sizeLimitAdvancedAv1NvencPreset,
            advancedH264CpuPreset: sizeLimitAdvancedH264CpuPreset,
            advancedH264NvencPreset: sizeLimitAdvancedH264NvencPreset,
            advancedHevcCpuPreset: sizeLimitAdvancedHevcCpuPreset,
            advancedHevcNvencPreset: sizeLimitAdvancedHevcNvencPreset,
            videoStream: sizeLimitedVideoStream,
            audioStream: sizeLimitedAudioStream,
            enableOverwriteOutput,
            ffmpegExperimental,
            treatInputFileModifiedTimeAsStart,
            treatOutputFileModifiedTimeAsStart,
            outputPlaybackRate,
            sourceFps: sizeLimitedSourceFps,
            sourceRotation: effectiveRotation,
            rotation: isRotationSet ? effectiveRotation : undefined,
            appendFfmpegCommandLog,
            audioGainDb: sizeLimitedAudioGainDb,
            // Each clip's own volume is applied after its mix (exportSegmentMath.ts).
            mixedAudioTracks: getMixedAudioTracks(),
            addedAudioFiles: sizeLimitedAddedAudio.files,
            overlayClips: hasOverlayClips ? overlayClips : undefined,
            overlayVideoWidth: sizeLimitedVideoStream.width,
            overlayVideoHeight: sizeLimitedVideoStream.height,
            onProgress: (jobProgress, metadata) => updateJobProgress({ jobIndex: mergedJobIndex, jobProgress, metadata }),
          });
          results.push(mergedResult);
          if (mergedResult.created) onFileWritten(mergedResult.path);
        }

        // The sounds go in before the files are named after their sizes; each remade file's size is what it is now.
        const clipFileResults = shouldProduceSeparateOutputs ? results.slice(0, sizeLimitedSegmentsForExport.length) : [];
        const { sizes: remadeSizes, incomplete: soundsIncomplete } = await putExportSounds({
          segments: sizeLimitedSegmentsForExport,
          files: clipFileResults,
          clipFiles: readExportClipFiles(sizeLimitedSegmentsForExport, clipFileResults),
          joinsClipFiles: false,
          merged: willMerge ? results.at(-1) : undefined,
          waiting: waitingForSounds,
          signal: exportAbort.signal,
          warnings,
          maxBytes: quality.sizeLimitMb * bytesPerMb,
        });
        results.forEach((result, index) => {
          const size = remadeSizes.get(result.path);
          if (size != null) results[index] = { ...result, size };
        });

        const shouldDecorateSeparateOutputs = shouldProduceSeparateOutputs && useAutoSeparateNaming;
        const shouldDecorateMergedOutput = willMerge && useAutoMergedNaming;
        const renamedOutputs = await maybeRenameSizeLimitedOutputs({
          results,
          shouldDecorateSeparateOutputs,
          shouldDecorateMergedOutput,
          controlMode: quality.controlMode,
          preset: quality.preset,
        });
        renamedOutputs.warnings.forEach((warning) => warnings.add(warning));

        const finalizedResults = renamedOutputs.results;
        const firstCreatedResult = finalizedResults.find(
          (result) => result.created,
        );
        const resultSummary = buildSizeLimitedResultSummary(
          finalizedResults,
          quality.sizeLimitMb,
        );
        appendSizeLimitedResultNotices(finalizedResults, notices, warnings, !exportGpuAcceleration);

        const { kept: exportedPaths, sizes: exportedSizes, removedAny: removedEmptyExports } = await keepNonEmptyExports(finalizedResults.filter((result) => result.created).map((result) => result.path), warnings);

        if (firstCreatedResult != null && simpleMode && !prefersReducedMotion && exportBatchRef.current == null) shootConfetti();

        // "Do this automatically after each export" in the clean-up dialog (asked first, when it asks).
        const askedForCleanup = exportedPaths.length > 0 && cleanupChoices.cleanupAfterExport === true && cleanupChoices.askForCleanup;
        const newCleanupChoices: CleanupChoicesType | undefined = exportedPaths.length > 0 && cleanupChoices.cleanupAfterExport
          ? (askedForCleanup ? await askForCleanupChoices({ afterExport: true }) : cleanupChoices)
          : undefined;

        // The original is only ever moved to the Recycle Bin through this checked path, whichever setting asks for it.
        const highlights = new Set<string>();
        if (simpleMode && resultSummary.skippedCount > 0) highlights.add(i18n.t('A file with that name was already there, so it was kept.'));
        const closedForRecycling = await recycleOriginalAfterExport({
          soundLeftOut: soundsLeftOutWarning != null,
          soundsIncomplete,
          highlights,
          wanted: shouldRecycleOriginalAfterExport(trashSourceAfterExport, askedForCleanup, newCleanupChoices),
          exportSignal: exportAbort.signal,
          cleanupAfter: newCleanupChoices,
          sourcePath: filePath,
          sourceIdentity,
          // An export kept under a temporary name (it couldn't be put in place) doesn't count: the original stays.
          allPlannedCreated: !removedEmptyExports && finalizedResults.length > 0 && finalizedResults.every((result) => result.created && result.postProcessingWarning == null),
          exportedPaths,
          notices,
          warnings,
        });

        if (newCleanupChoices != null) {
          await cleanupFiles({ ...newCleanupChoices, trashSourceFile: false }).catch((error) => {
            console.warn('Export completed but cleanup failed', error);
            warnings.add(i18n.t('Export finished, but cleanup could not be completed.'));
          });
        }

        if (!hideAllNotifications) showOsNotification(i18n.t(exportedPaths.length > 0 ? 'Export finished' : 'No new files were written'));
        const mergedFinal = willMerge ? finalizedResults.at(-1) : undefined;
        finishExport({
          exportedPaths,
          sizes: exportedSizes,
          warnings: [...warnings],
          mergedPath: mergedFinal?.created ? mergedFinal.path : undefined,
          closeAfter: shouldCloseAfterExport({ simpleMode, cleanupChoices, cleanupRan: newCleanupChoices != null, closedForRecycling, exportedCount: exportedPaths.length }),
          showResult: (extras) => openSizeLimitedFinishedDialog({
            filePaths: exportedPaths,
            warnings: [...warnings],
            notices: simpleMode ? [] : [...notices],
            highlight: [...highlights].join('\n') || undefined,
            summary: resultSummary,
            showDetails: !simpleMode,
            ...extras,
          }),
        });

        setExportCount((c) => c + (exportedPaths.length > 0 ? 1 : 0));
        setCurrentFileExportCount((c) => c + (exportedPaths.length > 0 ? 1 : 0));
        rememberExportedClip(filePath, sourceIdentity, exportedPaths);
        emitEvent({ eventName: 'export-complete', paths: exportedPaths });
        return;
      }

      if ((hasOverlayClips || hasSegmentSpeedChanges || hasSegmentCropChanges) && !soundOnlyExport) {
        if ((hasSegmentSpeedChanges || hasSegmentCropChanges) && !['mp4', 'mov', 'matroska'].includes(fileFormat ?? '')) {
          throw new UserFacingError(i18n.t('Speed and crop changes need an MP4, MOV or MKV file. Choose one of these, or Fit a file size.'));
        }
        if (
          activeVideoStream == null
          || activeVideoStream.width == null
          || activeVideoStream.height == null
        ) {
          throw new UserFacingError(
            i18n.t('Text export requires a readable video track.'),
          );
        }
        // The simple editor draws on the playing picture, or with that one left out on the first picture kept.
        const textPicture = simpleMode && !isCopyingStreamId(filePath, activeVideoStream.index)
          ? getRealVideoStreams(mainCopiedStreams)[0]
          : activeVideoStream;
        if (textPicture == null || !isCopyingStreamId(filePath, textPicture.index) || textPicture.width == null || textPicture.height == null) {
          throw new UserFacingError(
            i18n.t(
              'Text export requires the active video track to stay enabled.',
            ),
          );
        }

        let chaptersToAdd: Chapter[] | undefined;
        if (segmentsToChaptersOnly) {
          const sortedSegments = sortSegments(segmentsOrInverse.selected);
          if (hasAnySegmentOverlap(sortedSegments)) {
            errorToast(i18n.t('Make sure you have no overlapping segments.'));
            return;
          }
          chaptersToAdd = isMatroska(fileFormat)
            ? sortedSegments
            : convertSegmentsToChaptersWithGaps(sortedSegments);
        }

        const notices = new Set<string>();
        const warnings = new Set<string>(soundsLeftOutWarning != null ? [soundsLeftOutWarning] : []);
        notices.add(
          i18n.t('Text layers, speed and crop changes require video encoding during export.'),
        );
        if (hasAdditionalVideoStreamsForTextExport) {
          warnings.add(
            i18n.t(
              'Text export currently keeps only the active video track. Disable any extra video tracks if you need exact control.',
            ),
          );
        }

        const chapterNames = segmentsToChapters && !invertCutSegments
          ? segmentsToExport.map((segment) => segment.name)
          : undefined;
        // Joined clips that aren't kept apart go through FFmpeg once; whatever that can't carry goes clip by clip below.
        const oneRunJoin = simpleMode && willMerge && autoDeleteMergedSegments && chaptersToAdd == null && chapterNames == null
          ? planTextJoinInOneRun({ segments: segmentsToExport, copyFileStreams: exportedFileStreams, allFilesMeta, outFormat: fileFormat, preserveMetadataOnMerge, customTagsByFile, paramsByStreamId, videoStream: textPicture })
          : undefined;

        let cutFileNames: string[];
        if (oneRunJoin != null) {
          cutFileNames = [];
        } else if (willMerge && autoDeleteMergedSegments) {
          const generated = await generateCutFileNames(defaultCutFileTemplate);
          // Made and deleted again: never on a file already there (an earlier export's clips).
          cutFileNames = await getMergePartNames(generated.fileNames, isOutputNameTaken);
          addSourceSafetyNotice(generated.problems.sourceSafetyAdjustments, notices);
        } else {
          const generated = await generateCutFileNames(
            cutFileTemplateOrDefault,
          );
          cutFileNames = await keepClipNamesFree(generated.fileNames);
          if (generated.problems.error != null) {
            warnings.add(generated.problems.error);
            warnings.add(t('Fell back to default output file name'));
          }
          addSourceSafetyNotice(generated.problems.sourceSafetyAdjustments, notices);
        }

        exportAbort.signal.throwIfAborted();
        setExportWorking({ text: getCuttingText(segmentsToExport.length), detailText: withQuickExportLabel(undefined), phase: 'cutting' });
        // Read here, where they're known to be set: the closure below can't see that.
        const { index: videoStreamIndex, width: videoWidth, height: videoHeight } = textPicture;
        const videoFormat: Pick<FFprobeStream, 'codec_name' | 'pix_fmt' | 'side_data_list'> = textPicture;
        const cutWithTexts = (segments: typeof segmentsToExport, names: string[], onClipWritten: ((path: string, index: number) => void) | undefined) => cutMultipleWithTextOverlays({
          outputDir,
          segments,
          cutFileNames: names,
          fileDuration,
          sourceRotation: effectiveRotation,
          rotation: isRotationSet ? effectiveRotation : undefined,
          copyFileStreams: exportedFileStreams,
          allFilesMeta,
          outFormat: fileFormat,
          ffmpegExperimental,
          preserveMetadata,
          preserveMovData,
          preserveChapters,
          movFastStart,
          customTagsByFile,
          paramsByStreamId,
          chapters: chaptersToAdd,
          overlayClips,
          videoStreamIndex,
          videoFormat,
          sourceFps: getStreamFps(textPicture),
          videoWidth,
          videoHeight,
          encodeAllAudio: willMerge,
          signal: exportAbort.signal,
          onClipWritten,
          onProgress: setProgress,
        });
        const getMergedOutPath = async () => {
          const { fileNames, problems } = await generateCutMergedFileNames(
            cutMergedFileTemplateOrDefault,
          );
          if (problems.error != null) {
            warnings.add(problems.error);
            warnings.add(t('Fell back to default output file name'));
          }
          addSourceSafetyNotice(problems.sourceSafetyAdjustments, notices);

          const [fileName] = fileNames;
          invariant(fileName != null);
          return getOutPath({ customOutDir, filePath, fileName });
        };

        let mergedOutFilePath: string | undefined;
        let mergedResult: ExportedFile | undefined;
        let clipFiles: ReturnType<typeof readExportClipFiles> | undefined;
        if (oneRunJoin != null) {
          mergedOutFilePath = await getMergedOutPath();
          mergedResult = await joinWithTextOverlays({
            outputDir,
            outPath: mergedOutFilePath,
            segments: segmentsToExport,
            fileDuration,
            sourceRotation: effectiveRotation,
            rotation: isRotationSet ? effectiveRotation : undefined,
            outFormat: fileFormat!,
            ffmpegExperimental,
            preserveMovData,
            movFastStart,
            paramsByStreamId,
            overlayClips,
            videoStream: { ...textPicture, width: videoWidth, height: videoHeight },
            audioStream: oneRunJoin.audioStream,
            sourceFps: getStreamFps(textPicture),
            onProgress: setProgress,
            signal: exportAbort.signal,
          });
          if (mergedResult.created) onFileWritten(mergedResult.path);
        }
        // The one file made stands for the clips in the checks below: it's what this export set out to write.
        const outFiles = mergedResult != null ? [mergedResult] : await cutWithTexts(segmentsToExport, cutFileNames, onClipFileWritten);

        if (willMerge && oneRunJoin == null) {
          exportAbort.signal.throwIfAborted();
          setProgress(0);
          setExportWorking({ text: i18n.t('Joining your clips'), detailText: withQuickExportLabel(undefined), phase: 'cutting' });

          mergedOutFilePath = await getMergedOutPath();

          const { parts, freshParts } = await getMergeInputs(outFiles, cutFileNames, mergedOutFilePath, (segments, names) => cutWithTexts(segments, names, onMergePartWritten));
          // Read while the parts are there: they're deleted once joined.
          clipFiles = readExportClipFiles(segmentsToExport, parts);
          await clipFiles;
          mergedResult = await concatCutSegments({
            // Encoded, so each is exactly as long as its clip.
            partDurations: parts.length === segmentsToExport.length ? segmentsToExport.map((segment) => getSegmentOutputDuration(segment, outputPlaybackRate, fileDuration)) : undefined,
            customOutDir,
            outFormat: fileFormat,
            segmentPaths: parts.map(({ path }) => path),
            ffmpegExperimental,
            preserveMovData,
            movFastStart,
            onProgress: setProgress,
            chapterNames,
            preserveMetadataOnMerge,
            mergedOutFilePath,
            signal: exportAbort.signal,
            alsoProtect: exportProtectedPaths,
          });
          if (mergedResult.created) onFileWritten(mergedResult.path);

          const createdOutFiles = outFiles.flatMap((file) => (file.created ? [file.path] : []));
          await tryDeleteFiles(freshParts.flatMap((file) => (file.created ? [file.path] : [])));
          mergePartsWritten.length = 0;
          if (autoDeleteMergedSegments && mergedResult.created) await tryDeleteFiles(createdOutFiles);
        }

        if (outFiles.some((file) => !file.created)) notices.add(i18n.t('Existing outputs were skipped.'));
        // Advanced mode's reminder; the simple editor's result keeps to what matters.
        if (!exportConfirmEnabled && !simpleMode) {
          notices.add(
            i18n.t(
              'Export options are not shown. You can enable the export sheet again in Settings.',
            ),
          );
        }

        let extraStreamsFailed = false;
        if (exportExtraStreams) {
          try {
            setProgress(undefined);
            setExportWorking({
              text: i18n.t('Extracting {{count}} unprocessable tracks', {
                count: nonCopiedExtraStreams.length,
              }),
            });
            await extractStreams({
              customOutDir,
              streams: nonCopiedExtraStreams,
              signal: exportAbort.signal,
            });
            notices.add(
              i18n.t('Unprocessable streams were exported as separate files.'),
            );
          } catch (err) {
            console.error('Extra stream export failed', err);
            warnings.add(i18n.t('Unable to export unprocessable streams.'));
            extraStreamsFailed = true;
          }
        }

        const { incomplete: soundsIncomplete } = await putExportSounds({ segments: segmentsToExport, files: autoDeleteMergedSegments && mergedResult?.created === true ? [] : outFiles, clipFiles: clipFiles ?? readExportClipFiles(segmentsToExport, outFiles), merged: mergedResult, waiting: waitingForSounds, signal: exportAbort.signal, warnings });
        const { kept: exportedPaths, sizes: exportedSizes, removedAny: removedEmptyExports } = await keepNonEmptyExports(getWrittenExportPaths({ files: outFiles, merged: mergedResult, deletedSegments: autoDeleteMergedSegments && mergedResult?.created === true }), warnings);

        if ((outFiles.some((file) => file.created) || mergedResult?.created) && simpleMode && !prefersReducedMotion && exportBatchRef.current == null) shootConfetti();

        // "Do this automatically after each export" in the clean-up dialog (asked first, when it asks).
        const askedForCleanup = exportedPaths.length > 0 && cleanupChoices.cleanupAfterExport === true && cleanupChoices.askForCleanup;
        const newCleanupChoices: CleanupChoicesType | undefined = exportedPaths.length > 0 && cleanupChoices.cleanupAfterExport
          ? (askedForCleanup ? await askForCleanupChoices({ afterExport: true }) : cleanupChoices)
          : undefined;

        // The original is only ever moved to the Recycle Bin through this checked path, whichever setting asks for it.
        const highlights = new Set<string>();
        if (simpleMode && outFiles.some((file) => !file.created)) highlights.add(i18n.t('A file with that name was already there, so it was kept.'));
        const closedForRecycling = await recycleOriginalAfterExport({
          soundLeftOut: soundsLeftOutWarning != null,
          soundsIncomplete,
          highlights,
          wanted: shouldRecycleOriginalAfterExport(trashSourceAfterExport, askedForCleanup, newCleanupChoices),
          exportSignal: exportAbort.signal,
          cleanupAfter: newCleanupChoices,
          sourcePath: filePath,
          sourceIdentity,
          allPlannedCreated: !removedEmptyExports && !extraStreamsFailed && outFiles.length > 0 && outFiles.every((file) => file.created) && (mergedResult == null || mergedResult.created),
          exportedPaths,
          notices,
          warnings,
        });

        if (newCleanupChoices != null) {
          await cleanupFiles({ ...newCleanupChoices, trashSourceFile: false }).catch((error) => {
            console.warn('Export completed but cleanup failed', error);
            warnings.add(i18n.t('Export finished, but cleanup could not be completed.'));
          });
        }

        if (!hideAllNotifications) showOsNotification(i18n.t(exportedPaths.length > 0 ? 'Export finished' : 'No new files were written'));
        finishExport({
          exportedPaths,
          sizes: exportedSizes,
          warnings: [...warnings],
          mergedPath: mergedResult?.created ? mergedResult.path : undefined,
          closeAfter: shouldCloseAfterExport({ simpleMode, cleanupChoices, cleanupRan: newCleanupChoices != null, closedForRecycling, exportedCount: exportedPaths.length }),
          showResult: (extras) => openCutFinishedDialog({
            filePaths: exportedPaths,
            warnings: [...warnings],
            notices: simpleMode ? [] : [...notices],
            highlight: [...highlights].join('\n') || undefined,
            showAdvice: !simpleMode,
            ...extras,
          }),
        });

        setExportCount((c) => c + (exportedPaths.length > 0 ? 1 : 0));
        setCurrentFileExportCount((c) => c + (exportedPaths.length > 0 ? 1 : 0));
        rememberExportedClip(filePath, sourceIdentity, exportedPaths);
        emitEvent({ eventName: 'export-complete', paths: exportedPaths });
        return;
      }

      // Special segments-to-chapters mode:
      let chaptersToAdd: Chapter[] | undefined;
      if (segmentsToChaptersOnly) {
        const sortedSegments = sortSegments(segmentsOrInverse.selected);
        if (hasAnySegmentOverlap(sortedSegments)) {
          errorToast(i18n.t('Make sure you have no overlapping segments.'));
          return;
        }
        // matroska supports gaps, so we can use segments directly
        chaptersToAdd = isMatroska(fileFormat)
          ? sortedSegments
          : convertSegmentsToChaptersWithGaps(sortedSegments);
      }

      console.log('cutFileTemplate', cutFileTemplateOrDefault);

      const notices = new Set<string>();
      const warnings = new Set<string>(soundsLeftOutWarning != null ? [soundsLeftOutWarning] : []);

      const soundOnly = soundOnlyExport ? getSoundOnlyPlan({ isSizeLimited: quality.isSizeLimited, sizeMb: quality.sizeLimitMb }) : undefined;
      if (soundOnly?.tooSmall) throw new UserFacingError(i18n.t("This clip can't be made that small. Try a bigger size or a shorter clip."));
      const withSoundExt = (names: string[]) => (soundOnly == null ? names : withSoundFileExt(names, soundOnly.ext));
      // Fit a file size's own name templates, when the user set them (as the options show them).
      const soundOnlyCustomNames = soundOnly != null && quality.isSizeLimited;

      let cutFileNames: string[];
      // When deleting merged segments, use the default template so that we e.g. don't risk creating a folder structure
      // https://github.com/mifi/lossless-cut/issues/2637
      if (willMerge && autoDeleteMergedSegments) {
        const generated = await generateCutFileNames(defaultCutFileTemplate);
        // Made and deleted again: never on a file already there (an earlier export's clips).
        cutFileNames = await getMergePartNames(withSoundExt(generated.fileNames), isOutputNameTaken);
        addSourceSafetyNotice(generated.problems.sourceSafetyAdjustments, notices);
      } else {
        const customSoundNames = soundOnlyCustomNames && sizeLimitSeparateNamingMode !== 'auto';
        const generated = customSoundNames
          ? await generateSizeLimitedCustomCutFileNames(sizeLimitedCutFileTemplateOrDefault)
          : await generateCutFileNames(cutFileTemplateOrDefault);
        // A name the user wrote is used as written (Overwrite decides), as Fit a file size does; clip names, and the
        // default names a name that couldn't be used falls back to, get a number.
        cutFileNames = customSoundNames && generated.problems.error == null ? withSoundExt(generated.fileNames) : await keepClipNamesFree(withSoundExt(generated.fileNames));
        if (generated.problems.error != null) {
          console.warn(
            'Output segments file name invalid, using default instead',
            generated.fileNames,
          );
          warnings.add(generated.problems.error);
          warnings.add(t('Fell back to default output file name'));
        }
        addSourceSafetyNotice(generated.problems.sourceSafetyAdjustments, notices);
      }

      // throw (() => { const err = new Error('test'); err.code = 'ENOENT'; return err; })();
      exportAbort.signal.throwIfAborted();
      setExportWorking({ text: getCuttingText(segmentsToExport.length), detailText: withQuickExportLabel(undefined), phase: 'cutting' });
      const cutClips = (segments: typeof segmentsToExport, names: string[], onClipWritten: ((path: string, index: number) => void) | undefined) => (soundOnly != null ? cutSoundOnlyClips({
        outputDir,
        segments,
        fileDuration,
        cutFileNames: names,
        getTracks: (segment) => getKeptAudioTracks(segment),
        addedAudioFiles: sizeLimitedAddedAudio.files,
        copy: soundOnly.copy,
        encodeArgs: soundOnly.encodeArgs,
        outFormat: soundOnly.format,
        onProgress: setProgress,
        signal: exportAbort.signal,
        onClipWritten,
      }) : cutMultiple({
        outputDir,
        customOutDir,
        outFormat: fileFormat,
        fileDuration,
        rotation: isRotationSet ? effectiveRotation : undefined,
        copyFileStreams: exportedFileStreams,
        allFilesMeta,
        keyframeCut,
        segments,
        cutFileNames: names,
        onProgress: setProgress,
        shortestFlag,
        ffmpegExperimental,
        preserveMetadata,
        preserveMetadataOnMerge,
        preserveMovData,
        preserveChapters,
        movFastStart,
        avoidNegativeTs,
        customTagsByFile,
        paramsByStreamId,
        chapters: chaptersToAdd,
        detectedFps,
        readStarts: hasExportSounds,
        // From all the clips, so a fresh cut for the merge gets the same audio as the others.
        encodeAllAudio: willMerge && segmentsToExport.some((segment) => isClipVolumeChanged(segment)),
        signal: exportAbort.signal,
        onClipWritten,
      }));
      const outFiles = await cutClips(segmentsToExport, cutFileNames, onClipFileWritten);

      let mergedOutFilePath: string | undefined;
      let mergedResult: ExportedFile | undefined;
      let clipFiles: ReturnType<typeof readExportClipFiles> | undefined;

      if (willMerge) {
        console.log(
          'cutMergedFileTemplateOrDefault',
          cutMergedFileTemplateOrDefault,
        );

        exportAbort.signal.throwIfAborted();
        setProgress(0);
        setExportWorking({ text: i18n.t('Joining your clips'), detailText: withQuickExportLabel(undefined), phase: 'cutting' });

        const chapterNames = segmentsToChapters && !invertCutSegments
          ? segmentsToExport.map((s) => s.name)
          : undefined;

        const { fileNames, problems } = soundOnlyCustomNames && sizeLimitMergedNamingMode !== 'auto'
          ? await generateSizeLimitedCustomCutMergedFileNames(sizeLimitedCutMergedFileTemplateOrDefault)
          : await generateCutMergedFileNames(
            cutMergedFileTemplateOrDefault,
          );
        if (problems.error != null) {
          console.warn(
            'Merged file name invalid, using default instead',
            fileNames[0],
          );
          warnings.add(problems.error);
          warnings.add(t('Fell back to default output file name'));
        }
        addSourceSafetyNotice(problems.sourceSafetyAdjustments, notices);

        const [fileName] = withSoundExt(fileNames);
        invariant(fileName != null);
        mergedOutFilePath = getOutPath({ customOutDir, filePath, fileName });

        const { parts, freshParts } = await getMergeInputs(outFiles, cutFileNames, mergedOutFilePath, (segments, names) => cutClips(segments, names, onMergePartWritten));
        // Read while the parts are there: they're deleted once joined.
        clipFiles = readExportClipFiles(segmentsToExport, parts);
        await clipFiles;
        mergedResult = await concatCutSegments({
          customOutDir,
          outFormat: soundOnly?.format ?? fileFormat,
          segmentPaths: parts.map(({ path }) => path),
          ffmpegExperimental,
          preserveMovData,
          movFastStart,
          onProgress: setProgress,
          chapterNames,
          preserveMetadataOnMerge,
          mergedOutFilePath,
          signal: exportAbort.signal,
          alsoProtect: exportProtectedPaths,
        });
        if (mergedResult.created) onFileWritten(mergedResult.path);

        // don't delete existing files that were not created by losslesscut now (due to overwrite disabled) https://github.com/mifi/lossless-cut/issues/2436
        const createdOutFiles = outFiles.flatMap((f) => (f.created ? [f.path] : []));
        await tryDeleteFiles(freshParts.flatMap((file) => (file.created ? [file.path] : [])));
        mergePartsWritten.length = 0;
        if (autoDeleteMergedSegments && mergedResult.created) await tryDeleteFiles(createdOutFiles);
      }

      if (outFiles.some((file) => !file.created)) notices.add(i18n.t('Existing outputs were skipped.'));

      // Advanced mode's reminder; the simple editor's result keeps to what matters.
      if (!exportConfirmEnabled && !simpleMode) {
        notices.add(
          i18n.t(
            'Export options are not shown. You can enable the export sheet again in Settings.',
          ),
        );
      }

      invariant(mainFileFormat != null);
      // https://github.com/mifi/lossless-cut/issues/329
      if ((outFiles.some((file) => file.created) || mergedResult?.created) && isIphoneHevc(mainFileFormat, mainStreams)) {
        warnings.add(
          i18n.t(
            'There is a known issue with cutting iPhone HEVC videos. The output file may not work in all players.',
          ),
        );
      }

      // https://github.com/mifi/lossless-cut/issues/280
      if ((outFiles.some((file) => file.created) || mergedResult?.created) && !ffmpegExperimental && isProblematicAvc1(fileFormat, mainStreams)) {
        warnings.add(
          i18n.t(
            'There is a known problem with this file type, and the output might not be playable. You can work around this problem by enabling the "Experimental flag" under Settings.',
          ),
        );
      }

      let extraStreamsFailed = false;
      if (exportExtraStreams) {
        try {
          setProgress(undefined); // If extracting extra streams takes a long time, prevent loader from being stuck at 100%
          setExportWorking({
            text: i18n.t('Extracting {{count}} unprocessable tracks', {
              count: nonCopiedExtraStreams.length,
            }),
          });
          await extractStreams({
            customOutDir,
            streams: nonCopiedExtraStreams,
            signal: exportAbort.signal,
          });
          notices.add(
            i18n.t('Unprocessable streams were exported as separate files.'),
          );
        } catch (err) {
          console.error('Extra stream export failed', err);
          warnings.add(i18n.t('Unable to export unprocessable streams.'));
          extraStreamsFailed = true;
        }
      }

      if (outFiles.some((file) => file.created) && areWeCutting) notices.add(i18n.t('Cutpoints may be inaccurate.'));

      // Note: this should be after cleanup, so we don't accidentally open two dialogs at the same time, leading to error *and* success dialog simultaneously https://github.com/mifi/lossless-cut/issues/2609
      const { incomplete: soundsIncomplete } = await putExportSounds({ segments: segmentsToExport, files: autoDeleteMergedSegments && mergedResult?.created === true ? [] : outFiles, clipFiles: clipFiles ?? readExportClipFiles(segmentsToExport, outFiles), merged: mergedResult, waiting: waitingForSounds, signal: exportAbort.signal, warnings });
      const { kept: exportedPaths, sizes: exportedSizes, removedAny: removedEmptyExports } = await keepNonEmptyExports(getWrittenExportPaths({ files: outFiles, merged: mergedResult, deletedSegments: autoDeleteMergedSegments && mergedResult?.created === true }), warnings);

      if ((outFiles.some((file) => file.created) || mergedResult?.created) && simpleMode && !prefersReducedMotion && exportBatchRef.current == null) shootConfetti();

      // "Do this automatically after each export" in the clean-up dialog (asked first, when it asks).
      const askedForCleanup = exportedPaths.length > 0 && cleanupChoices.cleanupAfterExport === true && cleanupChoices.askForCleanup;
      const newCleanupChoices: CleanupChoicesType | undefined = exportedPaths.length > 0 && cleanupChoices.cleanupAfterExport
        ? (askedForCleanup ? await askForCleanupChoices({ afterExport: true }) : cleanupChoices)
        : undefined;

      // The original is only ever moved to the Recycle Bin through this checked path, whichever setting asks for it.
      const highlights = new Set<string>();
      if (simpleMode && outFiles.some((file) => !file.created)) highlights.add(i18n.t('A file with that name was already there, so it was kept.'));
      const closedForRecycling = await recycleOriginalAfterExport({
        soundLeftOut: soundsLeftOutWarning != null,
        soundsIncomplete,
        highlights,
        wanted: shouldRecycleOriginalAfterExport(trashSourceAfterExport, askedForCleanup, newCleanupChoices),
        exportSignal: exportAbort.signal,
        cleanupAfter: newCleanupChoices,
        sourcePath: filePath,
        sourceIdentity,
        allPlannedCreated: !removedEmptyExports && !extraStreamsFailed && outFiles.length > 0 && outFiles.every((file) => file.created) && (mergedResult == null || mergedResult.created),
        exportedPaths,
        notices,
        warnings,
      });

      if (newCleanupChoices != null) {
        await cleanupFiles({ ...newCleanupChoices, trashSourceFile: false }).catch((error) => {
          console.warn('Export completed but cleanup failed', error);
          warnings.add(i18n.t('Export finished, but cleanup could not be completed.'));
        });
      }

      if (!hideAllNotifications) showOsNotification(i18n.t(exportedPaths.length > 0 ? 'Export finished' : 'No new files were written'));
      finishExport({
        exportedPaths,
        sizes: exportedSizes,
        warnings: [...warnings],
        mergedPath: mergedResult?.created ? mergedResult.path : undefined,
        closeAfter: shouldCloseAfterExport({ simpleMode, cleanupChoices, cleanupRan: newCleanupChoices != null, closedForRecycling, exportedCount: exportedPaths.length }),
        showResult: (extras) => openCutFinishedDialog({
          filePaths: exportedPaths,
          warnings: [...warnings],
          notices: simpleMode ? [] : [...notices],
          highlight: [...highlights].join('\n') || undefined,
          showAdvice: !simpleMode,
          ...extras,
        }),
      });

      setExportCount((c) => c + (exportedPaths.length > 0 ? 1 : 0));
      setCurrentFileExportCount((c) => c + (exportedPaths.length > 0 ? 1 : 0));
      rememberExportedClip(filePath, sourceIdentity, exportedPaths);

      emitEvent({ eventName: 'export-complete', paths: exportedPaths });
    } catch (err) {
      emitEvent({ eventName: 'export-complete' });

      // An export that stopped part way: a merged-only one's clip files go, and the files still without their sounds.
      await tryDeleteFiles([...new Set([...mergePartsWritten, ...waitingForSounds])]);

      if (isAbortedError(err)) {
        // Cancel stops a batch too, not only this recording's export.
        if (exportBatchRef.current != null) exportBatchRef.current.cancelled = true;
        return;
      }

      // In a batch, a recording that fails is named on the result, and the next one goes on.
      if (exportBatchRef.current != null) {
        console.error('An export in a batch failed', err);
        exportBatchRef.current.failed.push(basename(filePath));
        return;
      }

      showOsNotification(i18n.t('Failed to export'));

      if (isExecaError(err)) {
        console.log('stdout:', getStdioString(err.stdout));
        console.error('stderr:', getStdioString(err.stderr));
      }

      // One card for every failure, the "Exported" card's twin (opened, not waited for, so the progress card goes as it
      // opens).
      showExportFailed(err, () => { onExportConfirmRef.current?.(quickExport); });
    } finally {
      setWorking(undefined);
      setProgress(undefined);
    }
  }, [
    sizeLimitedAddedAudio.files,
    getAddedSoundsRoomMb,
    hasExportSounds,
    getSoundsLeftOut,
    getSoundsLeftOutNote,
    getSoundOnlyPlan,
    exportProtectedPaths,
    withSoundFileExt,
    cutSoundOnlyClips,
    getKeptAudioTracks,
    mainCopiedStreams,
    soundOnlyExport,
    keepNonEmptyExports,
    showExportFailed,
    cutFileTemplate,
    finishExport,
    getMixedAudioTracks,
    activeVideoStream,
    recycleOriginalAfterExport,
    setProgress,
    trashSourceAfterExport,
    allFilesMeta,
    appendFfmpegCommandLog,
    appendSizeLimitedResultNotices,
    exportGpuAcceleration,
    areWeCutting,
    askForCleanupChoices,
    autoDeleteMergedSegments,
    avoidNegativeTs,
    buildSizeLimitedInternalFileNames,
    buildSizeLimitedResultSummary,
    cleanupChoices,
    cleanupFiles,
    concatCutSegments,
    copyFileStreams,
    customOutDir,
    customTagsByFile,
    cutFileTemplateOrDefault,
    cutMergedFileTemplateOrDefault,
    cutMultiple,
    cutMultipleWithTextOverlays,
    planTextJoinInOneRun,
    joinWithTextOverlays,
    detectedFps,
    effectiveRotation,
    effectiveSizeLimitedTransformSettings,
    enableOverwriteOutput,
    exportConfirmEnabled,
    exportExtraStreams,
    extractStreams,
    ffmpegExperimental,
    fileDuration,
    fileFormat,
    filePath,
    formatSizeLimitedJobStageText,
    formatRequestedSizeLimit,
    generateCutFileNames,
    generateCutMergedFileNames,
    generateSizeLimitedCustomCutFileNames,
    generateSizeLimitedCustomCutMergedFileNames,
    getSizeLimitedSeparateSuffixLabelForSegment,
    hasAdditionalVideoStreamsForTextExport,
    hasOverlayClips,
    hasSegmentSpeedChanges,
    hasSegmentCropChanges,
    hasSegmentVolumeChanges,
    rememberExportedClip,
    haveInvalidSegs,
    hideAllNotifications,
    invertCutSegments,
    isCopyingStreamId,
    isRotationSet,
    isSizeLimitedExport,
    keyframeCut,
    mainFileFormat,
    mainStreams,
    maybeRenameSizeLimitedOutputs,
    movFastStart,
    nonCopiedExtraStreams,
    numStreamsToCopy,
    openCutFinishedDialog,
    openSizeLimitedFinishedDialog,
    outputDir,
    outputPlaybackRate,
    overlayClips,
    paramsByStreamId,
    preserveChapters,
    preserveMetadata,
    preserveMetadataOnMerge,
    preserveMovData,
    prefersReducedMotion,
    getClipsWithSounds,
    putExportSounds,
    readExportClipFiles,
    resolveSafeOutPaths,
    setWorking,
    segmentsOrInverse.selected,
    segmentsToChapters,
    segmentsToChaptersOnly,
    segmentsToExport,
    shortestFlag,
    showOsNotification,
    simpleMode,
    sizeLimitAdvancedAv1CpuPreset,
    sizeLimitAdvancedAv1NvencPreset,
    sizeLimitAdvancedEncoder,
    sizeLimitAdvancedH264CpuPreset,
    sizeLimitAdvancedH264NvencPreset,
    sizeLimitAdvancedHevcCpuPreset,
    sizeLimitAdvancedHevcNvencPreset,
    sizeLimitAdvancedTwoPass,
    sizeLimitControlMode,
    sizeLimitMb,
    sizeLimitMergedNamingMode,
    sizeLimitPreset,
    sizeLimitSeparateNamingMode,
    sizeLimitVideoFormat,
    sizeLimitedAudioGainDb,
    sizeLimitedCutFileTemplateOrDefault,
    sizeLimitedCutMergedFileTemplateOrDefault,
    sizeLimitedSegmentsForExport,
    sizeLimitedSourceFps,
    sizeLimitedStreams,
    t,
    treatInputFileModifiedTimeAsStart,
    treatOutputFileModifiedTimeAsStart,
    tryDeleteFiles,
    willMerge,
    workingRef,
  ]);
  useEffect(() => {
    onExportConfirmRef.current = (quickExport) => onExportConfirm(quickExport);
  }, [onExportConfirm]);

  const runEditedBatchRef = useRef<() => Promise<void>>();
  // The batch belongs to the open export options: however they close, it's over.
  useEffect(() => {
    if (!exportConfirmOpen) setEditedBatch(undefined);
  }, [exportConfirmOpen]);

  const onExportPress = useCallback(async () => {
    if (!filePath) return;

    if (exportConfirmOpen && editedBatch != null) {
      // The options are open for "Export N edited": the key means what its button does.
      await runEditedBatchRef.current?.();
    } else if (!exportConfirmEnabled || exportConfirmOpen) {
      await onExportConfirm();
    } else {
      // Note: opening the export sheet must not touch the user's naming settings.
      // Simple mode used to clear both name templates and force naming to
      // "custom_template" on every open, which discarded the saved choice each time and,
      // because the size-limited default template resolves to the source file's own name,
      // pointed the export straight at the file being exported.
      setExportConfirmOpen(true);
      setStreamsSelectorShown(false);
    }
  }, [
    editedBatch,
    exportConfirmEnabled,
    exportConfirmOpen,
    filePath,
    onExportConfirm,
  ]);

  // Export straight away, without the sheet: Ctrl+click on Export or Ctrl+E with the sheet's last settings, and
  // Ctrl+1/2/3 once with a quick export preset's quality (the sheet keeps its own). Otherwise a normal export.
  const quickExport = useCallback(async (presetIndex?: number) => {
    if (!filePath || workingRef.current) return;
    const translate = (key: string, options: Record<string, string | number>) => i18n.t(key, options);
    const preset = presetIndex != null ? normalizeQuickExportPresets(quickExportPresets)[presetIndex] : undefined;
    // A shortcut left on a quick export that isn't there any more does nothing.
    if (presetIndex != null && preset == null) return;
    if (exportConfirmOpen && editedBatch != null && presetIndex == null) {
      await runEditedBatchRef.current?.();
      return;
    }
    await onExportConfirm(preset != null
      ? { label: getQuickExportPresetLabel(preset, translate), quality: preset }
      : { label: getLastSettingsLabel({ isSizeLimited: isSizeLimitedExport, sizeLimitMb }, translate) });
  }, [editedBatch, exportConfirmOpen, filePath, isSizeLimitedExport, onExportConfirm, quickExportPresets, sizeLimitMb, workingRef]);

  const captureSnapshot = useCallback(async () => {
    if (!filePath || workingRef.current) return;
    try {
      setWorking({ text: i18n.t('Exporting') });

      await withErrorHandling(async () => {
        const currentTime = getRelevantTime();
        const video = videoRef.current;
        invariant(video != null);
        const usingFfmpeg = usingPreviewFile || captureFrameMethod === 'ffmpeg';
        const outPath = usingFfmpeg
          ? await captureFrameFromFfmpeg({
            customOutDir,
            filePath,
            time: currentTime,
            captureFormat,
            quality: captureFrameQuality,
          })
          : await captureFrameFromTag({
            customOutDir,
            filePath,
            time: currentTime,
            captureFormat,
            quality: captureFrameQuality,
            video,
          });

        if (!hideAllNotifications) {
          // Not awaited: the message stays up while the editing goes on.
          getSwal().toast.fire({
            icon: 'success',
            title: i18n.t('Frame saved'),
            timer: 5000,
            showConfirmButton: true,
            confirmButtonText: i18n.t('Show in folder'),
            customClass: { popup: 'clippress-toast clippress-toast-action' },
          }).then(({ isConfirmed }) => {
            if (isConfirmed) showItemInFolder(outPath);
          });
        }
      }, i18n.t('Failed to capture frame'));
    } finally {
      setWorking(undefined);
    }
  }, [
    filePath,
    workingRef,
    setWorking,
    withErrorHandling,
    getRelevantTime,
    videoRef,
    usingPreviewFile,
    captureFrameMethod,
    captureFrameFromFfmpeg,
    customOutDir,
    captureFormat,
    captureFrameQuality,
    captureFrameFromTag,
    hideAllNotifications,
  ]);

  const captureSnapshotToClipboard = useCallback(async () => {
    if (!filePath || workingRef.current) return;
    try {
      setWorking({ text: i18n.t('Exporting') });

      await withErrorHandling(async () => {
        const currentTime = getRelevantTime();
        await captureFrameToClipboard({
          filePath,
          time: currentTime,
          quality: captureFrameQuality,
        });

        if (!hideAllNotifications) {
          getSwal().toast.fire({
            icon: 'success',
            title: t('Frame copied'),
          });
        }
      }, i18n.t('Failed to capture frame'));
    } finally {
      setWorking(undefined);
    }
  }, [
    captureFrameQuality,
    captureFrameToClipboard,
    filePath,
    getRelevantTime,
    hideAllNotifications,
    setWorking,
    t,
    withErrorHandling,
    workingRef,
  ]);

  const extractSegmentsFramesAsImages = useCallback(
    async (segments: SegmentBase[]) => {
      if (
        !filePath
        || detectedFps == null
        || workingRef.current
        || segments.length === 0
      ) return;
      const segmentsNumFrames = segments.reduce(
        (acc, { start, end }) => acc + (end == null ? 1 : (getFrameCount(end - start) ?? 0)),
        0,
      );
      // If all segments are markers, we shall export every marker as a file and therefore we don't have to ask user
      const areAllSegmentsMarkers = segments.every((seg) => seg.end == null);
      const captureFramesResponse = areAllSegmentsMarkers
        ? { filter: undefined, estimatedMaxNumFiles: segmentsNumFrames }
        : await askExtractFramesAsImages({
          segmentsNumFrames,
          plural: segments.length > 1,
          fps: detectedFps,
        });

      if (captureFramesResponse == null) return;

      try {
        setWorking({ text: i18n.t('Extracting frames') });
        console.log('Extracting frames as images', { captureFramesResponse });

        setProgress(0);

        let lastOutPath: string | undefined;

        const segmentProgresses: Record<number, number> = {};
        const handleSegmentProgress = (
          segIndex: number,
          segmentProgress: number,
        ) => {
          segmentProgresses[segIndex] = segmentProgress;
          const totalProgress = segments.reduce(
            (acc, _ignored, index) => acc + (segmentProgresses[index] ?? 0),
            0,
          );
          setProgress(totalProgress / segments.length);
        };

        // eslint-disable-next-line no-restricted-syntax
        for (const [index, segment] of segments.entries()) {
          const { start, end } = segment;
          invariant(filePath != null);
          // eslint-disable-next-line no-await-in-loop
          lastOutPath = await captureFramesRange({
            customOutDir,
            filePath,
            fps: detectedFps,
            fromTime: start,
            toTime: end,
            estimatedMaxNumFiles: captureFramesResponse.estimatedMaxNumFiles,
            captureFormat,
            quality: captureFrameQuality,
            filter: captureFramesResponse.filter,
            outputTimestamps: captureFrameFileNameFormat === 'timestamp',
            onProgress: (segmentProgress) => handleSegmentProgress(index, segmentProgress),
          });
        }
        if (!hideAllNotifications && lastOutPath != null) {
          showOsNotification(i18n.t('Frames have been extracted'));
          openExportFinishedDialog({
            filePath: lastOutPath,
            children: (
              <div style={{ wordWrap: 'break-word' }}>
                {i18n.t('Frames extracted to: {{path}}', { path: outputDir })}
              </div>
            ),
          });
        }
      } catch (err) {
        // The user's own Cancel isn't a failure.
        if (isAbortedError(err)) return;
        showOsNotification(i18n.t('Failed to extract frames'));
        handleError({ err, title: i18n.t('Failed to extract frames') });
      } finally {
        setWorking(undefined);
        setProgress(undefined);
      }
    },
    [
      filePath,
      detectedFps,
      setProgress,
      workingRef,
      getFrameCount,
      setWorking,
      hideAllNotifications,
      captureFramesRange,
      customOutDir,
      captureFormat,
      captureFrameQuality,
      captureFrameFileNameFormat,
      showOsNotification,
      openExportFinishedDialog,
      outputDir,
      handleError,
    ],
  );

  const extractCurrentSegmentFramesAsImages = useCallback(() => {
    if (currentCutSeg != null) extractSegmentsFramesAsImages([currentCutSeg]);
  }, [currentCutSeg, extractSegmentsFramesAsImages]);

  const extractSelectedSegmentsFramesAsImages = useCallback(
    () => extractSegmentsFramesAsImages(selectedSegments),
    [extractSegmentsFramesAsImages, selectedSegments],
  );

  const userChangePlaybackRate = useCallback(
    (dir: number, rateMultiplier?: number) => {
      const video = videoRef.current;
      if (!playingRef.current) {
        video!.play();
      } else {
        changeUserPlaybackRate(dir, rateMultiplier);
      }
    },
    [changeUserPlaybackRate, playingRef, videoRef],
  );

  const loadEdlFile = useCallback(
    async ({
      path,
      type,
      append = false,
    }: {
      path: string;
      type: EdlFileType;
      append?: boolean;
    }) => {
      console.log('Loading EDL file', type, path, append);
      // cannot clamDuration because the duration is null (if no file loaded) or duration of a different file (if switching files)
      // because of how react state works
      loadCutSegments({
        segments: await readEdlFile({ type, path, fps: detectedFps }),
        append,
      });
    },
    [detectedFps, loadCutSegments],
  );

  const applyProjectState = useCallback(
    ({
      mediaFilePath,
      project,
    }: {
      mediaFilePath: string;
      project: Awaited<ReturnType<typeof loadLlcProject>>;
    }) => {
      // The whole file loads no segments: its full-file segment is created once the media has loaded.
      const segments = getProjectSegmentsToLoad(project);
      if (segments.length > 0) loadCutSegments({ segments, append: false, asOpened: true });
      setCustomTagsByFile(
        project.streamEdits?.customTags != null
          ? { [mediaFilePath]: project.streamEdits.customTags }
          : {},
      );
      streamParamsHistory.reset(
        project.streamEdits?.streamParams != null
          && project.streamEdits.streamParams.length > 0
          ? new Map([
            [
              mediaFilePath,
              new Map(
                project.streamEdits.streamParams.map(
                  ({ streamId, params }) => [streamId, { ...params }],
                ),
              ),
            ],
          ])
          : new Map(),
      );
      overlayClipsHistory.reset(project.overlayClips ?? []);
      cropShapeHistory.reset(project.cropShape ?? 'original');
      soundsHistory.reset(getProjectSounds(project));
      setSelectedOverlayId(undefined);
    },
    [cropShapeHistory, loadCutSegments, overlayClipsHistory, soundsHistory, streamParamsHistory],
  );

  const loadSubtitleTrackToSegments = useCallback(
    async (streamId: number) => {
      invariant(filePath != null);
      setWorking(true);
      try {
        setStreamsSelectorShown(false);
        loadCutSegments({
          segments: await extractSubtitleTrackToSegments(filePath, streamId),
          append: true,
          clampDuration: fileDuration,
        });
      } finally {
        setWorking(undefined);
      }
    },
    [fileDuration, filePath, loadCutSegments, setWorking],
  );

  const loadMedia = useCallback(
    async ({
      filePath: fp,
      projectPath,
      relocatedFrom,
    }: {
      filePath: string;
      projectPath?: string | undefined;
      /** The recording was found in a new place: its edits move here (#16). */
      relocatedFrom?: RelocatedRecording | undefined;
    }) => {
      // Every loadMedia call claims a generation. A load whose generation is no longer
      // current has been superseded by a newer file, so it must not touch state.
      loadGenerationRef.current += 1;
      const generation = loadGenerationRef.current;
      const isStale = () => generation !== loadGenerationRef.current;

      // The project file the opened state comes from, if any.
      let loadedProjectPath: string | undefined;
      // Other copies found holding the same edits ("Both" keeps two), which autosave then needn't write again.
      let sameCopyPaths: string[] = [];
      // Read first and applied along with everything else about the file, so a move between recordings is one update.
      let applyProject: (() => void) | undefined;

      async function loadProject(path: string) {
        const project = await loadLlcProject(path);
        applyProject = () => applyProjectState({ mediaFilePath: fp, project });
        loadedProjectPath = path;
      }

      // Projects found in older places (next to the recording, the export folder), to move to the Recycle Bin once the
      // project is saved in ClipPress's folder; and those left at a relocated recording's old place.
      let sidecarsToRetire: string[] = relocatedFrom?.projectCopies ?? [];

      async function tryFindAndLoadProjectFile({
        chapters,
        cod,
      }: {
        chapters: FFprobeChapter[];
        cod: string | undefined;
      }) {
        // The unreadable file is set aside as a .replaced- backup, so the edits can still be recovered.
        const reportUnreadableEdits = (err: unknown) => {
          console.error('EDL load failed, but continuing', err);
          errorToast(simpleMode
            ? i18n.t("This recording's edits couldn't be read, so it opened without them. Their file is kept.")
            : `${i18n.t('Failed to load segments')} (${err instanceof Error && err.message})`);
        };
        const applyOrReport = (apply: () => void) => () => {
          try {
            apply();
          } catch (err) {
            reportUnreadableEdits(err);
          }
        };
        try {
          // Where the setting saves first, then ClipPress's folder, the export folder and next to the recording.
          const storeEnv = getProjectStoreEnv();
          const found: { path: string, mtimeMs: number }[] = [];
          for (const candidate of getProjectLookupPaths(fp, projectFileLocation, cod, storeEnv)) {
            // MAS only allows fs.access (pathExists) if we don't have access to input dir yet, so check first if the file exists,
            // so we don't need to annoy the user by asking for permission if the project file doesn't exist
            if (await mainApi.pathExists(candidate)) {
              let mtimeMs = 0;
              try {
                ({ mtimeMs } = await lstat(candidate));
              } catch {
                // Can't tell its age: it still counts, after any copy that can
              }
              found.push({ path: candidate, mtimeMs });
            }
          }
          if (found.length > 0) {
            // More than one copy (the setting was changed, "Both", or an older version saved next to the recording): the
            // most recently saved edits win; on a tie, the place the setting points to (the order above). One that
            // can't be read is passed over for the next.
            const { opened, unreadable } = await readNewestProjectCopy(found, async (path) => {
              // Next to the recording we may have to ask the user, because we need to read it
              if (dirname(path) === dirname(fp)) await ensureAccessToSourceDir(fp);
              return loadLlcProject(path);
            }, (err) => err instanceof DirectoryAccessDeclinedError);
            const unreadablePaths = unreadable.map(({ path }) => path);
            for (const { path, error } of unreadable) logProjectFiles('warn', `Could not read the edits in ${path}: ${error instanceof Error ? error.message : String(error)}`);
            // Autosave is about to save what is opened everywhere the setting points (or the first edit, if nothing could
            // be opened): what it didn't open is kept under another name next to it first.
            const savePaths = getProjectSavePaths(fp, projectFileLocation, customOutDir, storeEnv);
            if (autoSaveProjectFile) sameCopyPaths = await keepCopiesNotOpened({ savePaths, openedPath: opened?.path, unreadable: unreadablePaths });
            // Reported below, and the recording opens without edits.
            if (opened == null) throw unreadable[0]?.error;
            if (unreadable.length > 0) getSwal().toast.fire({ icon: 'warning', timer: 10000, text: i18n.t('The newest copy of your edits couldn\'t be read, so an earlier copy was opened.') });
            applyProject = applyOrReport(() => applyProjectState({ mediaFilePath: fp, project: opened.project }));
            loadedProjectPath = opened.path;
            // Only its own: one in the export folder is named after its recording only, so it may be another's.
            const toRetire = getProjectCopiesToRetire(found.map(({ path }) => path).filter((path) => !unreadablePaths.includes(path)), projectFileLocation, savePaths, isWindows || isMac);
            sidecarsToRetire = [...sidecarsToRetire, ...(await filterOwnProjectFiles(fp, toRetire, opened.path))];
            return;
          }

          // OK, we didn't find a project file, instead maybe try to create project (segments) from chapters
          const edl = tryMapChaptersToEdl(chapters);
          if (
            edl.length > 0
            && (enableImportChapters === 'always'
              || (enableImportChapters === 'ask'
                && (await askForImportChapters({ simpleMode }))))
          ) {
            console.log('Convert chapters to segments', edl);
            applyProject = applyOrReport(() => loadCutSegments({ segments: edl, append: false }));
          }
        } catch (err) {
          if (err instanceof DirectoryAccessDeclinedError) throw err;
          reportUnreadableEdits(err);
        }
      }

      performance.mark('clippress:load-start');
      setWorking({ text: i18n.t('Opening {{name}}', { name: basename(fp) }), quiet: true });
      try {
        // Need to check if file is actually readable
        const pathReadAccessErrorCode = await getPathReadAccessError(fp);
        if (pathReadAccessErrorCode != null) {
          let errorMessage: string | undefined;
          if (pathReadAccessErrorCode === 'ENOENT') errorMessage = i18n.t('The media you tried to open does not exist');
          else if (['EACCES', 'EPERM'].includes(pathReadAccessErrorCode)) {
            errorMessage = i18n.t(
              'You do not have permission to access this file',
            );
          } else {
            errorMessage = i18n.t(
              'Could not open media due to error {{errorCode}}',
              { errorCode: pathReadAccessErrorCode },
            );
          }
          errorToast(errorMessage);
          return;
        }

        // Not sure why this one is needed, but I think sometimes fs.access doesn't fail but it fails when actually trying to read
        if (!(await havePermissionToReadFile(fp))) {
          errorToast(i18n.t('You do not have permission to access this file'));
          return;
        }

        performance.mark('clippress:load-probe-start');
        // Stat first: a recording probed before and unchanged since (Next clip, a reopen) skips ffprobe.
        const fileStats = await readFileStats(fp);
        const ffprobeMeta = await readFileFfprobeMetaCached(fp, fileStats);
        performance.mark('clippress:load-probed');
        // console.log('file meta read', fileMeta);

        const fileFormatNew = await getDefaultOutFormat({
          filePath: fp,
          fileMeta: ffprobeMeta,
        });
        if (!fileFormatNew) throw new Error('Unable to determine file format');

        const timecode = autoLoadTimecode
          ? getTimecodeFromStreams(ffprobeMeta.streams)
          : undefined;

        const [firstVideoStream] = getRealVideoStreams(ffprobeMeta.streams);
        const [firstAudioStream] = getReadableSounds(ffprobeMeta.streams);

        const copyStreamIdsForPathNew = fromPairs(
          ffprobeMeta.streams.map((stream) => [
            stream.index,
            shouldCopyStreamByDefault(stream) && !isSpareSound(stream, ffprobeMeta.streams),
          ]),
        );

        const validDuration = isDurationValid(
          parseFloat(ffprobeMeta.format.duration),
        );

        const hevcPlaybackSupported = enableNativeHevc && (await hevcPlaybackSupportedPromise);

        // need to ensure we have access to write to working directory
        const cod = await ensureWritableOutDir({
          inputPath: fp,
          outDir: customOutDir,
        });

        // Projects saved next to the recording are written to its folder, so ensure access to that one too
        if (projectFileLocation === 'recording' || projectFileLocation === 'both') await ensureAccessToSourceDir(fp);

        const foundHtml5FriendlyFile = await findExistingHtml5FriendlyFile(
          fp,
          cod,
        );
        const playerHandlesVideo = willPlayerProperlyHandleVideo({
          streams: ffprobeMeta.streams,
          hevcPlaybackSupported,
          isMasBuild,
        });
        // A sound-only stand-in left beside a recording the player can show (made for damaged frames before Beta 7)
        // no longer forces the slow preview: damaged frames are skipped now.
        const existingHtml5FriendlyFile = foundHtml5FriendlyFile?.usingDummyVideo && playerHandlesVideo ? undefined : foundHtml5FriendlyFile;

        const needsAutoHtml5ify = !existingHtml5FriendlyFile
          && !playerHandlesVideo
          && validDuration;

        console.log('loadMedia', {
          filePath: fp,
          customOutDir: cod,
          projectPath,
        });

        // BEGIN STATE UPDATES:
        if (isStale()) return;

        const applyExistingHtml5FriendlyFile = () => {
          if (existingHtml5FriendlyFile == null) return;
          console.log(
            'Found existing html5 friendly file',
            existingHtml5FriendlyFile.path,
          );
          setUsingDummyVideo(existingHtml5FriendlyFile.usingDummyVideo);
          setPreviewFilePath(existingHtml5FriendlyFile.path);
        };

        // Moving to another recording with nothing slow to do first (Next clip, a clip from the list): the editor stays
        // until the new one replaces it in a single update, instead of passing through the start screen, whose lists
        // would all start loading in the middle of this open. The closing recording stays editable, and saved, until then.
        const movingStraightToAnother = openFilePathRef.current != null && openFilePathRef.current !== fp && !needsAutoHtml5ify;
        if (movingStraightToAnother) {
          videoRef.current?.pause();
          saveProjectNow();
        } else {
          resetState();
          clearSegColorCounter();
          applyExistingHtml5FriendlyFile();
        }

        if (needsAutoHtml5ify) {
          // Try to auto-html5ify if there are known issues with this file
          // 'fastest' works with almost all video files
          await html5ifyAndLoadWithPreferences(
            cod,
            fp,
            'fastest',
            firstVideoStream != null,
            firstAudioStream != null,
            parseFfprobeDuration(ffprobeMeta.format.duration),
          );
          if (isStale()) return;
        }

        // Reading a project file that is still being saved (by the previous file, or the previous
        // open of this file) would miss its latest edits, and the next save would then drop them.
        await whenProjectSaved();
        if (isStale()) return;

        performance.mark('clippress:load-before-project');
        if (projectPath) {
          await loadProject(projectPath);
          // Edits opened on purpose (or a relocated recording's) replace what this recording had: kept as a backup.
          if (autoSaveProjectFile) sameCopyPaths = await keepCopiesAboutToBeReplaced(getProjectSavePaths(fp, projectFileLocation, customOutDir, getProjectStoreEnv()), projectPath);
        } else {
          await tryFindAndLoadProjectFile({
            chapters: ffprobeMeta.chapters,
            cod,
          });
        }
        if (isStale()) return;

        // Everything from here to setFilePath happens in one go, so React shows it as a single update.
        if (movingStraightToAnother) {
          resetFileState();
          clearSegColorCounter();
          applyExistingHtml5FriendlyFile();
        }
        applyProject?.();

        // throw new Error('test');

        // eslint-disable-next-line no-inner-declarations
        function getFps() {
          if (firstVideoStream != null) return getStreamFps(firstVideoStream);
          if (firstAudioStream != null) return getStreamFps(firstAudioStream);
          return undefined;
        }

        if (timecode) setStartTimeOffset(timecode);
        setDetectedFps(getFps());
        setMainFileMeta({
          ffprobeMeta,
          stats: {
            size: fileStats.size,
            atime: fileStats.atimeMs,
            mtime: fileStats.mtimeMs,
            ctime: fileStats.ctimeMs,
            birthtime: fileStats.birthtimeMs,
          },
        });
        setCopyStreamIdsForPath(fp, () => copyStreamIdsForPathNew);
        setDetectedFileFormat(fileFormatNew);
        if (outFormatLocked) {
          setFileFormat(outFormatLocked);
        } else {
          const recommendedDefaultFormat = mapRecommendedDefaultFormat({
            sourceFormat: fileFormatNew,
            streams: ffprobeMeta.streams,
          });
          if (recommendedDefaultFormat.message) {
            showNotification({
              icon: 'info',
              text: recommendedDefaultFormat.message,
            });
          }
          setFileFormat(recommendedDefaultFormat.format);
        }

        // only show one toast, or else we will only show the last one
        if (
          existingHtml5FriendlyFile
          && !existingHtml5FriendlyFile.usingDummyVideo
        ) {
          showPreviewFileLoadedMessage(
            basename(existingHtml5FriendlyFile.path),
          );
        } else if (needsAutoHtml5ify) {
          showNotNativelySupportedMessage();
        } else if (isAudioDefinitelyNotSupported(ffprobeMeta.streams)) {
          showNotification({
            icon: 'info',
            text: i18n.t(
              'The audio track is not supported while previewing. You can convert to a supported format from the menu',
            ),
          });
        } else if (!validDuration) {
          getSwal().toast.fire({
            icon: 'warning',
            timer: 10000,
            text: i18n.t(
              "This file does not have a valid duration. This may cause issues. You can try to fix the file's duration from the File menu",
            ),
          });
        }

        if (isStale()) return;
        // Autosave compares later changes with the state opened here.
        setProjectSession({ id: generation, loadedProjectPath, ...(loadedProjectPath != null && sameCopyPaths.length > 0 ? { sameCopyPaths } : {}) });
        if (sidecarsToRetire.length > 0) sidecarRetirementRef.current = { sessionId: generation, paths: sidecarsToRetire };
        // A relocated recording takes the place of its old entries.
        setRecentFiles((list) => addRecentFile((relocatedFrom?.mediaPaths ?? []).reduce((rest, oldPath) => removeRecentFile(rest, oldPath, isWindows || isMac), list), fp, Date.now(), isWindows || isMac));
        setShelfFolder(dirname(fp));
        setShelfAnchorPath(fp);
        // This needs to be last, because it triggers <video> to load the video
        // If not, onVideoError might be triggered before setWorking() has been cleared.
        // https://github.com/mifi/lossless-cut/issues/515
        performance.mark('clippress:load-file-set');
        setFilePath(fp);
      } catch (err) {
        // A superseded load must not reset the newer file's state nor surface its error,
        // but it still has to stop propagating, so swallow it here.
        if (isStale()) {
          console.warn('Ignoring error from superseded file load', fp, err);
          return;
        }
        if (err instanceof DirectoryAccessDeclinedError) return;
        resetState();
        throw err;
      }
    },
    [
      projectFileLocation,
      autoSaveProjectFile,
      setWorking,
      enableImportChapters,
      ensureAccessToSourceDir,
      loadCutSegments,
      autoLoadTimecode,
      enableNativeHevc,
      ensureWritableOutDir,
      customOutDir,
      resetState,
      resetFileState,
      saveProjectNow,
      videoRef,
      clearSegColorCounter,
      setCopyStreamIdsForPath,
      setDetectedFileFormat,
      outFormatLocked,
      setUsingDummyVideo,
      setPreviewFilePath,
      html5ifyAndLoadWithPreferences,
      setFileFormat,
      showNotification,
      showPreviewFileLoadedMessage,
      showNotNativelySupportedMessage,
      applyProjectState,
      whenProjectSaved,
      setRecentFiles,
      simpleMode,
    ],
  );

  const toggleLastCommands = useCallback(
    () => setLastCommandsVisible((val) => !val),
    [],
  );
  const toggleSettings = useCallback(
    () => setSettingsVisible((val) => !val),
    [],
  );

  const stepKeyframe = useKeyframeStepper({
    enabled: simpleMode && keyframesEnabled,
    filePath,
    videoStream: activeVideoStream,
    detectedFps,
    getRelevantTime,
    commandedTimeRef,
    seekAbs,
  });

  const seekClosestKeyframe = useCallback(
    (direction: number) => {
      // The simple editor has no list of them: it reads the ones around when asked.
      if (simpleMode) {
        stepKeyframe(direction);
        return;
      }
      // Look from one frame on, so a jump doesn't find the keyframe we're already at
      const step = detectedFps ? 1 / detectedFps : 0.1;
      const time = findNearestKeyFrameTime({
        time: getRelevantTime() + direction * step,
        direction,
      });
      if (time == null) return;
      seekAbs(time);
    },
    [detectedFps, findNearestKeyFrameTime, getRelevantTime, seekAbs, simpleMode, stepKeyframe],
  );

  // Alt+← / → in the simple editor, which shows no keyframes: the clip edge before or after.
  const seekClipEdge = useCallback((direction: -1 | 1) => {
    if (!isDurationValid(fileDuration)) return;
    const time = findClipEdge({ time: getRelevantTime(), clips: isInitialSegment(cutSegments) ? [] : cutSegments, duration: fileDuration, direction, frame: 1 / (detectedFps || 30) });
    if (time != null) seekAbs(time);
  }, [cutSegments, detectedFps, fileDuration, getRelevantTime, seekAbs]);

  const onTimelineWheel = useTimelineScroll({
    wheelSensitivity,
    mouseBindings,
    invertTimelineScroll,
    zoomRel,
    seekRel,
    shortStep,
    seekClosestKeyframe,
  });

  const seekAccelerationRef = useRef(1);

  const userOpenSingleFile = useCallback(
    async ({
      path: pathIn,
      isLlcProject,
    }: {
      path: string;
      isLlcProject?: boolean;
    }) => {
      let path = pathIn;
      let projectPath: string | undefined;
      let relocatedFrom: RelocatedRecording | undefined;

      // Open .llc AND media referenced within
      if (isLlcProject) {
        console.log('Loading LLC project', path);
        const project = await loadLlcProject(path);
        const { mediaFileName } = project;

        console.log({ mediaFileName });
        if (!mediaFileName) return;

        // Next to the project, or where it says the recording is (a project from ClipPress's own folder isn't next to it).
        // Note: MAS only allows fs.stat (pathExists) if we don't have access to input dir yet
        let mediaFilePath: string | undefined;
        for (const candidate of getProjectMediaCandidates(project, path, getProjectStoreEnv())) {
          if (await mainApi.pathExists(candidate)) {
            mediaFilePath = candidate;
            break;
          }
        }

        if (mediaFilePath == null) {
          // Moved or renamed: the user can point to it, and the edits move with it (#16).
          const oldMediaPath = getProjectMediaOldPath(project, path, customOutDir, getProjectStoreEnv()) ?? pathJoin(dirname(path), mediaFileName);
          const relocation = await relocateRecording({ oldMediaPath, otherOldMediaPaths: project.mediaFilePath != null ? [project.mediaFilePath] : [], project, projectPath: path });
          if (relocation == null) return;
          ({ mediaPath: mediaFilePath, relocatedFrom } = relocation);
        }

        projectPath = path;

        // We might need to get user's access to the project file's directory, in order to read the media file
        try {
          await ensureAccessToSourceDir(mediaFilePath);
        } catch (err) {
          if (err instanceof DirectoryAccessDeclinedError) return;
        }
        path = mediaFilePath;
      }

      if (/\.vob$/i.test(path) && mustDisallowVob()) return;

      await loadMedia({ filePath: path, projectPath, relocatedFrom });
    },
    [customOutDir, ensureAccessToSourceDir, loadMedia, relocateRecording],
  );

  // todo merge with userOpenFiles?
  const batchOpenSingleFile = useCallback(
    async (path: string) => {
      if (workingRef.current) return;
      if (filePath === path) return;
      closeExportResultDialog();
      setWorking({ text: i18n.t('Opening clip'), quiet: true });
      try {
        await withErrorHandling(async () => {
          try {
            await userOpenSingleFile({ path });
          } catch (err) {
            // Next clip and Up next move past it instead of offering it again.
            if (err instanceof UnsupportedFileError) {
              const info = await lstat(path).catch(() => undefined);
              if (info != null) setUnopenableShelfKeys((keys) => new Set([...keys, shelfThumbnailKey({ path, name: basename(path), modifiedAt: info.mtimeMs, size: info.size })]));
            }
            throw err;
          }
        }, i18n.t('Failed to open file'));
      } finally {
        setWorking(undefined);
      }
    },
    [workingRef, filePath, closeExportResultDialog, setWorking, withErrorHandling, userOpenSingleFile],
  );

  /** Opens a clip from the shelf, or tidies the shelf if it has gone (recycled or moved meanwhile). */
  const openShelfClip = useCallback(async (path: string) => {
    if (!(await mainApi.pathExists(path))) {
      refreshShelf();
      showNotification({ icon: 'info', text: i18n.t('That clip is no longer in its folder.') });
      return;
    }
    await batchOpenSingleFile(path);
  }, [batchOpenSingleFile, refreshShelf, showNotification]);
  useEffect(() => {
    openShelfClipRef.current = (path) => { openShelfClip(path); };
  }, [openShelfClip]);
  // The shelf's "Export N edited" (Beta 7): the export options once, then each edited recording opened and exported with
  // them, one after another. The end is back on the recording it started on, with every file on one Exported card.
  // The latest one: a batch runs across several opens, and an older one still thinks its own recording is open.
  const batchOpenSingleFileRef = useRef(batchOpenSingleFile);
  useEffect(() => {
    batchOpenSingleFileRef.current = batchOpenSingleFile;
  }, [batchOpenSingleFile]);

  // The latest of each, for a batch that runs across several opens.
  const allFilesMetaRef = useRef(allFilesMeta);
  const copyStreamIdsByFileRef = useRef(copyStreamIdsByFile);
  useEffect(() => {
    allFilesMetaRef.current = allFilesMeta;
    copyStreamIdsByFileRef.current = copyStreamIdsByFile;
  }, [allFilesMeta, copyStreamIdsByFile]);

  const startEditedBatch = useCallback((paths: string[]) => {
    if (filePath == null || workingRef.current) return;
    setEditedBatch(paths);
    setStreamsSelectorShown(false);
    setExportConfirmOpen(true);
  }, [filePath, workingRef]);

  const runEditedBatch = useCallback(async () => {
    const paths = editedBatch;
    setEditedBatch(undefined);
    setExportConfirmOpen(false);
    if (paths == null || paths.length === 0) return;
    const startPath = filePathNowRef.current;
    const batch = { exported: [] as string[], sizes: new Map<string, number>(), failed: [] as string[], warnings: [] as string[], cancelled: false };
    // "Sound off" or "Picture off" chosen in the options holds for every recording, not only the one that was open.
    const startStreams = startPath != null ? allFilesMetaRef.current[startPath]?.streams : undefined;
    const startKept = startPath != null ? copyStreamIdsByFileRef.current[startPath] : undefined;
    const isOff = (type: string) => {
      const ofType = (startStreams ?? []).filter((stream) => stream.codec_type === type);
      return startKept != null && ofType.length > 0 && ofType.every((stream) => !startKept[stream.index]);
    };
    const off: Record<string, boolean> = { video: isOff('video'), audio: isOff('audio') };
    // Not tied to painting: a minimized window paints nothing, and the batch must go on.
    const settle = async () => {
      for (let i = 0; i < 2; i += 1) {
        // eslint-disable-next-line no-await-in-loop
        await new Promise((resolve) => { setTimeout(resolve, 30); });
      }
    };
    // The open recording first: it needs no opening.
    const ordered = startPath != null && paths.includes(startPath) ? [startPath, ...paths.filter((path) => path !== startPath)] : paths;
    // The editor exports what it shows: wait until it shows the recording, its edits included.
    const showsNow = async (path: string) => {
      for (let tries = 0; tries < 300 && filePathNowRef.current !== path; tries += 1) {
        // eslint-disable-next-line no-await-in-loop
        await new Promise((resolve) => { setTimeout(resolve, 50); });
      }
      if (filePathNowRef.current !== path) return false;
      await whenVideoLoaded(path);
      await settle();
      return true;
    };
    const applyOptions = (path: string) => {
      if (path === startPath || !(off['video'] || off['audio'])) return;
      const streams = allFilesMetaRef.current[path]?.streams ?? [];
      setCopyStreamIdsForPath(path, (old) => ({ ...old, ...fromPairs(streams.flatMap(({ index, codec_type: type }) => (off[type] ? [[index, false]] : []))) }));
    };
    exportBatchRef.current = batch;
    setBatchProtectedPaths(ordered);
    await settle();
    try {
      for (const [index, path] of ordered.entries()) {
        if (batch.cancelled) break;
        let ready = filePathNowRef.current === path;
        if (!ready) {
          // eslint-disable-next-line no-await-in-loop
          await batchOpenSingleFileRef.current(path);
          // eslint-disable-next-line no-await-in-loop
          ready = await showsNow(path);
          if (ready) {
            applyOptions(path);
            // eslint-disable-next-line no-await-in-loop
            await settle();
          }
        }
        if (ready) {
          // eslint-disable-next-line no-await-in-loop
          await onExportConfirmRef.current?.({ label: i18n.t('{{index}} of {{count}}', { index: index + 1, count: ordered.length }) });
        } else {
          batch.failed.push(basename(path));
        }
      }
    } finally {
      exportBatchRef.current = undefined;
      setBatchProtectedPaths([]);
    }
    // Back where it started, before the result shows (opening a recording closes a result).
    if (startPath != null && filePathNowRef.current !== startPath && await mainApi.pathExists(startPath)) {
      await batchOpenSingleFileRef.current(startPath);
      await showsNow(startPath);
    }
    if (batch.exported.length === 0 && batch.failed.length === 0) return;
    const autoCopied = copyAfterExport && isWindows && batch.exported.length > 0
      ? mainApi.copyFilesToClipboard(batch.exported).then(() => true, (err: unknown) => {
        console.warn('Unable to copy the exported videos', err);
        return false;
      })
      : undefined;
    if (!hideAllNotifications) {
      openCutFinishedDialog({
        filePaths: batch.exported,
        sizes: batch.sizes,
        warnings: [...batch.failed.map((name) => i18n.t('{{file}} couldn\'t be exported.', { file: name })), ...batch.warnings],
        notices: [],
        showAdvice: false,
        autoCopied,
      });
    }
  }, [copyAfterExport, editedBatch, hideAllNotifications, openCutFinishedDialog, setCopyStreamIdsForPath, whenVideoLoaded]);
  useEffect(() => {
    runEditedBatchRef.current = runEditedBatch;
  }, [runEditedBatch]);

  const openNextClip = useCallback(() => {
    if (nextClip != null) openShelfClip(nextClip.path);
  }, [nextClip, openShelfClip]);
  const chooseShelfFolder = useCallback(async () => {
    const { canceled, filePaths } = await showOpenDialog({
      properties: ['openDirectory'],
      ...((shelfFolder ?? lastOpenedPathRef.current) != null ? { defaultPath: (shelfFolder ?? lastOpenedPathRef.current)! } : {}),
      title: t('Choose a folder'),
    });
    const [folder] = filePaths;
    if (canceled || folder == null) return;
    setShelfFolder(folder);
  }, [shelfFolder, t]);

  const batchFileJump = useCallback(
    (direction: number, alsoOpen: boolean) => {
      if (batchFiles.length === 0) return;

      let newSelectedBatchFiles: [string];
      if (selectedBatchFiles.length === 0) {
        newSelectedBatchFiles = [batchFiles[0]!.path];
      } else {
        const selectedFilePath = selectedBatchFiles[direction > 0 ? selectedBatchFiles.length - 1 : 0];
        const pathIndex = batchFiles.findIndex(
          ({ path }) => path === selectedFilePath,
        );
        if (pathIndex === -1) return;
        const nextFile = batchFiles[pathIndex + direction];
        if (!nextFile) return;
        newSelectedBatchFiles = [nextFile.path];
      }

      setSelectedBatchFiles(newSelectedBatchFiles);
      if (alsoOpen) batchOpenSingleFile(newSelectedBatchFiles[0]);
    },
    [batchFiles, batchOpenSingleFile, selectedBatchFiles],
  );

  const batchOpenSelectedFile = useCallback(() => {
    const [firstSelectedBatchFile] = selectedBatchFiles;
    if (firstSelectedBatchFile == null) return;
    batchOpenSingleFile(firstSelectedBatchFile);
  }, [batchOpenSingleFile, selectedBatchFiles]);

  const onBatchFileSelect = useCallback(
    (path: string) => {
      if (selectedBatchFiles.includes(path)) batchOpenSingleFile(path);
      else setSelectedBatchFiles([path]);
    },
    [batchOpenSingleFile, selectedBatchFiles],
  );

  const goToTimecode = useCallback(async () => {
    if (!filePath) return;
    // Simple mode writes the time like the clock that opened this (0:12.40) and always reads it that way,
    // whatever the advanced time format is set to. Its typing tips sit behind an "i" rather than on screen.
    const showHours = (fileDuration ?? 0) >= 3600;
    const timecode = await promptTimecode(simpleMode ? {
      initialValue: formatClockTime(commandedTimeRef.current, { decimals: 2, showHours }),
      title: i18n.t('Go to a time'),
      help: i18n.t('Type a time like 1:30, or +5 or -5 to jump from where you are.'),
      allowRelative: true,
      inputPlaceholder: formatClockTime(0, { decimals: 2, showHours }),
      parse: (value) => parseDuration(value),
      invalidMessage: i18n.t("That isn't a time. Try something like 1:30."),
    } : {
      initialValue: formatTimecode({ seconds: commandedTimeRef.current }),
      title: i18n.t('Seek to timecode'),
      description: i18n.t('Use + and - for relative seek'),
      allowRelative: true,
      inputPlaceholder: timecodePlaceholder,
    });

    if (timecode === undefined) return;

    if (timecode.relDirection != null) seekRel(timecode.duration * timecode.relDirection);
    else seekAbs(timecode.duration);
  }, [
    filePath,
    fileDuration,
    simpleMode,
    promptTimecode,
    formatTimecode,
    commandedTimeRef,
    timecodePlaceholder,
    seekRel,
    seekAbs,
  ]);

  const goToTimecodeDirect = useCallback(
    async ({ time: timeStr }: { time: string }) => {
      if (!filePath) return;
      invariant(timeStr != null);
      const timecode = parseTimecode(timeStr);
      invariant(timecode != null);
      seekAbs(timecode);
    },
    [filePath, parseTimecode, seekAbs],
  );

  const toggleStreamsSelector = useCallback(
    () => setStreamsSelectorShown((v) => !v),
    [],
  );

  const handleShowStreamsSelectorClick = useCallback(() => {
    setStreamsSelectorShown(true);
  }, []);

  const extractAllStreams = useCallback(async () => {
    if (!filePath) return;

    if (
      !(await confirmDialog({
        focusConfirm: true,
        title: t('Extract all tracks'),
        description: t('Saves each track that\'s switched on as its own file.'),
        confirmButtonText: t('Extract'),
      }))
    ) return;

    if (workingRef.current) return;
    try {
      setWorking({ text: i18n.t('Extracting all streams') });
      setStreamsSelectorShown(false);
      const [firstExtractedPath] = await extractStreams({
        customOutDir,
        streams: mainCopiedStreams,
      });
      if (!hideAllNotifications && firstExtractedPath != null) {
        showOsNotification(i18n.t('All tracks have been extracted'));
        openExportFinishedDialog({
          filePath: firstExtractedPath,
          children: i18n.t('All streams have been extracted as separate files'),
        });
      }
    } catch (err) {
      showOsNotification(i18n.t('Failed to extract tracks'));

      if (err instanceof RefuseOverwriteError) {
        showRefuseToOverwrite();
      } else if (err instanceof UserFacingError) {
        errorToast(err.message);
      } else {
        errorToast(i18n.t('Failed to extract all streams'));
        console.error('Failed to extract all streams', err);
      }
    } finally {
      setWorking(undefined);
    }
  }, [
    confirmDialog,
    customOutDir,
    extractStreams,
    filePath,
    hideAllNotifications,
    mainCopiedStreams,
    openExportFinishedDialog,
    setWorking,
    showOsNotification,
    t,
    workingRef,
  ]);

  const askStartTimeOffset = useCallback(async () => {
    const newStartTimeOffset = await promptTimecode({
      initialValue:
        startTimeOffset !== undefined
          ? formatTimecode({ seconds: startTimeOffset })
          : undefined,
      title: i18n.t('Start time offset'),
      help: i18n.t('Times are shown as if the video started here instead of at 0, e.g. to match its own timecode. The file isn\'t changed.'),
      confirmButtonText: i18n.t('Set'),
      inputPlaceholder: timecodePlaceholder,
      allowRelative: true,
    });

    if (newStartTimeOffset === undefined || newStartTimeOffset.duration < 0) return;

    const duration = newStartTimeOffset.relDirection != null
      ? newStartTimeOffset.duration * newStartTimeOffset.relDirection
      : newStartTimeOffset.duration;
    setStartTimeOffset(duration);
  }, [formatTimecode, promptTimecode, startTimeOffset, timecodePlaceholder]);

  const toggleKeyboardShortcuts = useCallback(
    () => setKeyboardShortcutsVisible((v) => !v),
    [],
  );

  const tryFixInvalidDuration = useCallback(async () => {
    if (!checkFileOpened() || workingRef.current) return;
    try {
      setWorking({ text: i18n.t('Fixing file duration') });
      setProgress(0);
      await withErrorHandling(async () => {
        invariant(fileFormat != null);
        const path = await fixInvalidDuration({
          fileFormat,
          customOutDir,
          onProgress: setProgress,
        });
        showNotification({
          icon: 'info',
          text: i18n.t('Duration has been fixed'),
        });

        await loadMedia({ filePath: path });
      }, i18n.t('Failed to fix file duration'));
    } finally {
      setWorking(undefined);
      setProgress(undefined);
    }
  }, [
    checkFileOpened,
    customOutDir,
    fileFormat,
    fixInvalidDuration,
    loadMedia,
    setProgress,
    setWorking,
    showNotification,
    withErrorHandling,
    workingRef,
  ]);

  const addStreamSourceFile = useCallback(
    async (path: string) => {
      const added = allFilesMeta[path];
      if (added != null && path === filePath) return undefined;
      if (added != null) {
        // Added before: all its tracks are kept again.
        setCopyStreamIdsForPath(path, (old) => ({ ...old, ...fromPairs(added.streams.flatMap((stream) => (!isSpareSound(stream, added.streams) ? [[stream.index, true]] : []))) }));
        return undefined;
      }
      const fileMeta = await readFileFfprobeMeta(path);
      // console.log('streams', fileMeta.streams);
      setExternalFilesMeta((old) => ({ ...old, [path]: fileMeta }));
      setCopyStreamIdsForPath(path, () => fromPairs(fileMeta.streams.map((stream) => [stream.index, !isSpareSound(stream, fileMeta.streams)])));
      return fileMeta;
    },
    [allFilesMeta, filePath, setCopyStreamIdsForPath],
  );

  const updateStreamParams = useCallback<
    Parameters<typeof StreamsSelector>[0]['updateStreamParams']
  >(
    (fileId, streamId, setter) => setParamsByStreamId(
      produce((draft: ParamsByStreamId) => {
        if (!draft.has(fileId)) draft.set(fileId, new Map());
        const fileMap = draft.get(fileId);
        invariant(fileMap != null);
        if (!fileMap.has(streamId)) fileMap.set(streamId, {});

        const params = fileMap.get(streamId);
        invariant(params != null);
        setter(params);
      }),
      // Dragging a gain slider is one undo step.
      { coalesceKey: `stream:${fileId}:${streamId}` },
    ),
    [setParamsByStreamId],
  );

  const updateAudioGainForStream = useCallback(
    (streamId: number, audioGainDb: number) => {
      if (filePath == null) return;

      updateStreamParams(filePath, streamId, (params) => {
        // eslint-disable-next-line no-param-reassign
        params.audioGainDb = audioGainDb === defaultAudioGainDb ? undefined : audioGainDb;
      });
    },
    [filePath, updateStreamParams],
  );

  const captureSnapshotAsCoverArt = useCallback(async () => {
    if (!filePath) return;
    await withErrorHandling(async () => {
      const currentTime = getRelevantTime();
      const path = await captureFrameFromFfmpeg({
        customOutDir,
        filePath,
        time: currentTime,
        captureFormat,
        quality: captureFrameQuality,
      });
      const fileMeta = await addStreamSourceFile(path);
      if (!fileMeta) return;
      const firstIndex = fileMeta.streams[0]!.index;
      updateStreamParams(path, firstIndex, (params) => {
        // eslint-disable-next-line no-param-reassign
        params.disposition = 'attached_pic';
      });
      showNotification({
        text: i18n.t('Current frame has been set as cover art'),
      });
    }, i18n.t('Failed to capture frame'));
  }, [
    addStreamSourceFile,
    captureFormat,
    captureFrameFromFfmpeg,
    captureFrameQuality,
    customOutDir,
    filePath,
    getRelevantTime,
    showNotification,
    updateStreamParams,
    withErrorHandling,
  ]);

  const batchLoadPaths = useCallback((newPaths: string[], append?: boolean) => {
    setBatchFiles((existingFiles) => {
      const mapPathsToFiles = (paths: string[]) => paths.map((path) => ({ path, name: basename(path) }));
      if (append) {
        const newUniquePaths = newPaths.filter(
          (newPath) => !existingFiles.some(
            ({ path: existingPath }) => newPath === existingPath,
          ),
        );
        const [firstNewUniquePath] = newUniquePaths;
        if (firstNewUniquePath == null) return existingFiles;
        setSelectedBatchFiles([firstNewUniquePath]);
        return [...existingFiles, ...mapPathsToFiles(newUniquePaths)];
      }
      const [firstNewPath] = newPaths;
      invariant(firstNewPath != null);
      setSelectedBatchFiles([firstNewPath]);
      return mapPathsToFiles(newPaths);
    });
  }, []);

  // "Add it after" (Beta 8): the dropped video is joined onto this recording as it is (no re-encoding), and the joined
  // recording opens with the edits made so far and the added video as one more clip after them. One recording again,
  // so every tool and every export works on it, an Original-quality export without re-encoding included.
  const addVideoAfter = useCallback(async (addedPath: string) => {
    if (filePath == null || !isDurationValid(fileDuration)) return;
    const added = await readFileFfprobeMeta(addedPath);
    const addedDuration = Number(added.format.duration);
    const joinedStreams = getJoinedStreams(mainStreams, added.streams);
    if (!(addedDuration > 0) || joinedStreams == null) {
      // Said in the corner, like other things that can't be done right now: nothing failed.
      showNotification({ icon: 'info', text: i18n.t('Only a video recorded the same way (same size, frame rate and format) can go after this one.') });
      return;
    }
    // Beside the recording, named after both.
    const { dir, name, ext } = parsePath(filePath);
    const joinedName = getJoinedName(name, parsePath(addedPath).name);
    // A name nothing has: neither a file, nor edits kept for a recording of that name (left from one since deleted, or
    // another's in a shared folder), which writing this one's edits would replace.
    const getSavePaths = (mediaPath: string) => getProjectSavePaths(mediaPath, projectFileLocation, customOutDir, getProjectStoreEnv());
    // Only "there's nothing there" counts as free: a place that can't be looked at right now stops the adding.
    const isThere = async (path: string) => {
      try {
        await lstat(path);
        return true;
      } catch (err) {
        if (err instanceof Error && 'code' in err && err.code === 'ENOENT') return false;
        throw err;
      }
    };
    const isTaken = async (mediaPath: string) => (await Promise.all([mediaPath, ...getSavePaths(mediaPath)].map((path) => isThere(path)))).some(Boolean);
    let outPath = pathJoin(dir, `${joinedName}${ext}`);
    // eslint-disable-next-line no-await-in-loop
    for (let n = 2; await isTaken(outPath); n += 1) outPath = pathJoin(dir, `${joinedName} (${n})${ext}`);
    // Which tracks the export keeps, and their settings, by the place each has in the joined recording.
    const keptTracks = copyStreamIdsByFile[filePath] != null
      ? fromPairs(joinedStreams.map((stream, index) => [index, copyStreamIdsByFile[filePath]![stream.index] === true]))
      : undefined;
    const trackParams = paramsByStreamId.get(filePath);
    const joinedTrackParams = trackParams != null
      ? new Map(joinedStreams.flatMap((stream, index) => (trackParams.has(stream.index) ? [[index, trackParams.get(stream.index)!] as const] : [])))
      : undefined;

    setWorking({ text: i18n.t('Adding the video') });
    let addedIndex = 0;
    try {
      const { created } = await concatFiles({
        paths: [filePath, addedPath],
        outPath,
        outDir: dir,
        // The recording's own type, whichever one exports are set to: that holds everything it has.
        outFormat: mapRecommendedDefaultFormat({ sourceFormat: detectedFileFormat, streams: joinedStreams }).format ?? fileFormat,
        metadataFromPath: filePath,
        includeAllStreams: true,
        streams: joinedStreams,
        ffmpegExperimental,
        onProgress: setProgress,
        preserveMovData,
        movFastStart,
        preserveMetadataOnMerge: false,
        chapters: undefined,
      });
      if (!created) throw new UserFacingError(i18n.t('Unable to add the video'));
      const joinedDuration = Number((await readFileFfprobeMeta(outPath)).format.duration);
      // The joined recording must be as long as its two parts: anything else means the join went wrong.
      if (!(Math.abs(joinedDuration - (fileDuration + addedDuration)) < 1)) {
        await unlinkWithRetry(outPath).catch(() => undefined);
        throw new UserFacingError(i18n.t('Unable to add the video'));
      }

      // The edits so far, and the added video as one more clip. An untouched recording becomes a clip of its own, so
      // each video can be trimmed. With "Removed" clips nothing is added: what isn't removed is kept anyway.
      const clipsSoFar = isUntouchedInitialSegment(cutSegments)
        ? cutSegments.map((segment) => ({ ...omit(segment, 'initial'), start: 0, end: fileDuration }))
        : cutSegments;
      addedIndex = clipsSoFar.length;
      const addedClip: StateSegment = { segId: nanoid(), start: fileDuration, end: joinedDuration, name: parsePath(addedPath).name, selected: true, segColorIndex: addedIndex };
      const project = buildLlcProjectData({
        mediaFilePath: outPath,
        cutSegments: invertCutSegments ? cutSegments : [...clipsSoFar, addedClip],
        customTagsByFile: customTagsByFile[filePath] != null ? { [outPath]: customTagsByFile[filePath] } : {},
        paramsByStreamId: joinedTrackParams != null ? new Map([[outPath, joinedTrackParams]]) : new Map(),
        overlayClips,
        cropShape,
        sounds,
      });
      // Where this recording's edits are kept, so it opens with them.
      const [savePath] = getSavePaths(outPath);
      invariant(savePath != null);
      await mkdir(dirname(savePath), { recursive: true });
      await writeLlcProject(savePath, withMediaDuration(encodeLlcProjectFile(project, joinedDuration), joinedDuration));
    } finally {
      setProgress(undefined);
    }
    await userOpenSingleFile({ path: outPath });
    // On the added video, so it's seen where it landed.
    await whenVideoLoaded(outPath);
    // Another recording was opened meanwhile: this one's choices and place are nothing to it.
    if (filePathNowRef.current !== outPath) return;
    if (keptTracks != null) setCopyStreamIdsForPath(outPath, (opened) => ({ ...opened, ...keptTracks }));
    if (!invertCutSegments) {
      setCurrentSegIndex(addedIndex);
      seekAbs(fileDuration);
    }
  }, [concatFiles, copyStreamIdsByFile, setCopyStreamIdsForPath, cropShape, customOutDir, customTagsByFile, cutSegments, detectedFileFormat, ffmpegExperimental, fileDuration, fileFormat, filePath, invertCutSegments, mainStreams, movFastStart, overlayClips, paramsByStreamId, preserveMovData, projectFileLocation, seekAbs, setCurrentSegIndex, setProgress, setWorking, showNotification, sounds, userOpenSingleFile, whenVideoLoaded]);

  const userOpenFiles = useCallback(
    async (newFilePathsIn?: string[]) => {
      await withErrorHandling(async () => {
        let newFilePaths = newFilePathsIn;
        if (!newFilePaths || newFilePaths.length === 0) return;

        // The user has moved on to the next clip, so the previous export's result dialog
        // should not stay parked over the new one. Only that dialog is dismissed; a
        // dialog still waiting for an answer keeps the screen.
        closeExportResultDialog();

        console.log('userOpenFiles');
        console.log(newFilePaths.join('\n'));

        lastOpenedPathRef.current = newFilePaths[0]!;

        let firstNewFilePath = newFilePaths[0]!;

        // Simple mode: a folder goes on the shelf, and its first clip opens.
        if (simpleMode && newFilePaths.length === 1 && (await lstat(firstNewFilePath)).isDirectory()) {
          if (workingRef.current) {
            showNotification({ icon: 'info', text: i18n.t('ClipPress is busy. Open the file again when the current task has finished.') });
            return;
          }
          const folder = firstNewFilePath;
          const queue = buildShelfQueue(await listShelfFolder(folder), { order: shelfOrder, exports: shelfExports, caseInsensitive: isWindows || isMac });
          // All exported: the first one that opens.
          const first = pickNextClip(queue, undefined, isWindows || isMac, unopenableShelfKeys) ?? queue.find((item) => !unopenableShelfKeys.has(shelfThumbnailKey(item.file)))?.file;
          if (first == null) {
            errorToast(i18n.t('No videos in this folder'));
            return;
          }
          setShelfFolder(folder);
          await batchOpenSingleFile(first.path);
          return;
        }

        // first check if it is a single directory, and if so, read it recursively
        if (
          newFilePaths.length === 1
          && (await lstat(firstNewFilePath)).isDirectory()
        ) {
          console.log('Reading directory...');
          invariant(firstNewFilePath != null);
          newFilePaths = await readDirRecursively(firstNewFilePath);
          if (newFilePaths.length === 0) {
            errorToast(i18n.t('No files found in folder'));
            return;
          }
        }

        // Only allow opening regular files
        for (const path of newFilePaths) {
          const fileStat = await lstat(path);

          if (!fileStat.isFile()) {
            errorToast(i18n.t('Cannot open anything else than regular files'));
            console.warn('Not a file:', path);
            return;
          }
        }

        if (newFilePaths.length > 1 && alwaysConcatMultipleFiles) {
          batchLoadPaths(newFilePaths);
          setConcatDialogOpen(true);
          return;
        }

        firstNewFilePath = newFilePaths[0]!;
        invariant(firstNewFilePath != null);

        // https://en.wikibooks.org/wiki/Inside_DVD-Video/Directory_Structure
        if (
          newFilePaths.length === 1
          && /^video_ts$/i.test(basename(firstNewFilePath))
        ) {
          if (mustDisallowVob()) return;
          newFilePaths = await readVideoTs(firstNewFilePath);
        }

        if (workingRef.current) {
          // Say why nothing happened, instead of ignoring the file (#60).
          showNotification({ icon: 'info', text: i18n.t('ClipPress is busy. Open the file again when the current task has finished.') });
          return;
        }
        try {
          setWorking({ text: i18n.t('Opening clip'), quiet: true });

          // If it's a project file (not llc) and we have an already opened file, import segments from the project
          const matchingImportProjectType = getImportProjectType(firstNewFilePath);
          if (matchingImportProjectType) {
            if (!checkFileOpened()) return;
            await loadEdlFile({
              path: firstNewFilePath,
              type: matchingImportProjectType,
              append: true,
            });
            return;
          }

          const filePathLowerCase = firstNewFilePath.toLowerCase();
          const isLlcProject = filePathLowerCase.endsWith('.llc');

          // A project's or subtitles' segments can go onto the open recording.
          const kind = isLlcProject ? 'project' : (filePathLowerCase.endsWith('.srt') ? 'subtitles' : 'media');
          const hasBatch = batchFiles.length > 0;

          const ask = async (question: Parameters<typeof askForFileOpenChoice>[0]) => {
            setFileQuestionShown(true);
            try {
              return await askForFileOpenChoice(question);
            } finally {
              setFileQuestionShown(false);
            }
          };

          let openFileResponse: string | undefined;
          if (newFilePaths.length > 1) {
            if (!enableAskForFileOpenAction || !isFileOpened) {
              // Without asking, several files go to the batch list (LosslessCut #2894). With nothing open, the first opens too:
              // the list is beside the open recording.
              openFileResponse = isFileOpened ? 'addToBatch' : 'openFirstOfSeveral';
            } else {
              // Several files onto an open recording: the same question as for one. Open opens the first; the others wait
              // in the file list, as when several are opened with nothing open.
              const choice = await ask({
                fileName: i18n.t('{{name}} and {{count}} more', { name: basename(firstNewFilePath), count: newFilePaths.length - 1 }),
                openLabel: i18n.t('Open the first'),
                extras: getFilesOpenExtras({ simpleMode }, i18n.t),
              });
              openFileResponse = choice === 'open' ? 'openFirstOfSeveral' : choice;
            }
          } else if (enableAskForFileOpenAction && (isFileOpened || hasBatch)) {
            // One page: open it, or add its sound or picture to this recording; advanced mode's other choices are under
            // More options. Only what the file has: one that can't be read offers neither (opening it says why).
            const droppedStreams = isFileOpened && kind === 'media' ? (await readFileFfprobeMeta(firstNewFilePath).catch(() => undefined))?.streams ?? [] : [];
            openFileResponse = await ask({
              fileName: basename(firstNewFilePath),
              openLabel: i18n.t('Open it'),
              extras: getFileOpenExtras({
                kind,
                hasPicture: getRealVideoStreams(droppedStreams).length > 0,
                hasSound: getReadableSounds(droppedStreams).length > 0,
                simpleMode,
                isFileOpened,
                invertCutSegments,
                hasBatch,
              }, i18n.t),
            });
          } else openFileResponse = 'open';

          if (openFileResponse === 'open') {
            await userOpenSingleFile({ path: firstNewFilePath, isLlcProject });
            return;
          }
          if (openFileResponse === 'project') {
            await loadEdlFile({ path: firstNewFilePath, type: 'llc' });
            return;
          }
          if (openFileResponse === 'subtitles') {
            await loadEdlFile({ path: firstNewFilePath, type: 'srt' });
            return;
          }
          if (openFileResponse === 'tracks') {
            await addStreamSourceFile(firstNewFilePath);
            // Goes on to choose them.
            setStreamsSelectorShown(true);
            return;
          }
          if (openFileResponse === 'tracksAudio') {
            await addSound(firstNewFilePath);
            return;
          }
          if (openFileResponse === 'addAfter') {
            await addVideoAfter(firstNewFilePath);
            return;
          }
          if (openFileResponse === 'addToBatch') {
            batchLoadPaths(newFilePaths, true);
            return;
          }
          if (openFileResponse === 'openFirstOfSeveral') {
            batchLoadPaths(newFilePaths, true);
            await userOpenSingleFile({ path: firstNewFilePath, isLlcProject });
            return;
          }
          if (openFileResponse === 'mergeWithCurrentFile') {
            const batchPaths = new Set<string>();
            if (filePath) batchPaths.add(filePath);
            newFilePaths.forEach((path) => batchPaths.add(path));
            batchLoadPaths([...batchPaths]);
            if (batchPaths.size > 1) setConcatDialogOpen(true);
          }
          // else: no match means dialog canceled or nothing useful to do:
        } finally {
          setWorking(undefined);
        }
      }, i18n.t('Failed to open file'));
    },
    [
      withErrorHandling,
      addVideoAfter,
      alwaysConcatMultipleFiles,
      workingRef,
      batchLoadPaths,
      setWorking,
      isFileOpened,
      batchFiles.length,
      enableAskForFileOpenAction,
      invertCutSegments,
      checkFileOpened,
      closeExportResultDialog,
      loadEdlFile,
      userOpenSingleFile,
      addSound,
      addStreamSourceFile,
      filePath,
      showNotification,
      simpleMode,
      shelfOrder,
      shelfExports,
      batchOpenSingleFile,
      unopenableShelfKeys,
    ],
  );

  const openFilesDialog = useCallback(async () => {
    // On Windows and Linux an open dialog can not be both a file selector and a directory selector, so if you set `properties` to `['openFile', 'openDirectory']` on these platforms, a directory selector will be shown. #1995
    const { canceled, filePaths } = await showOpenDialog({
      properties: ['openFile', 'multiSelections'],
      defaultPath: lastOpenedPathRef.current!,
      title: t('Open file'),
    });
    if (canceled) return;
    userOpenFiles(filePaths);
  }, [t, userOpenFiles]);

  const openDirDialog = useCallback(async () => {
    const { canceled, filePaths } = await showOpenDialog({
      properties: ['openDirectory', 'multiSelections'],
      defaultPath: lastOpenedPathRef.current!,
      title: t('Open folder'),
    });
    if (canceled) return;
    userOpenFiles(filePaths);
  }, [t, userOpenFiles]);

  /** Opens a recording from the welcome screen's list. One that was moved or deleted can be found, with its edits (#16). */
  const openRecentFile = useCallback(async (path: string) => {
    if (await mainApi.pathExists(path)) {
      await userOpenFiles([path]);
      return;
    }
    if (workingRef.current) return;
    closeExportResultDialog();
    await withErrorHandling(async () => {
      // Its newest edits that can be read, wherever they are kept.
      const oldPlaceCopies = await findProjectFiles(getProjectLookupPaths(path, projectFileLocation, customOutDir, getProjectStoreEnv()));
      const { opened, unreadable } = await readNewestProjectCopy(oldPlaceCopies, loadLlcProject);
      for (const { path: copy, error } of unreadable) console.warn('Could not read the edits of a missing recording', copy, error);
      const project = opened?.project;
      const relocation = await relocateRecording({ oldMediaPath: path, project, projectPath: opened?.path });
      if (relocation == null || workingRef.current) return;
      // Moved together with edits kept next to it: whichever copy is newest, at the old place or the new, is opened
      // (the others are kept aside as usual), never an older one over a newer.
      const newPlaceCopies = await findProjectFiles(getProjectLookupPaths(relocation.mediaPath, projectFileLocation, customOutDir, getProjectStoreEnv()));
      const projectPath = newPlaceCopies.length > 0
        ? (await readNewestProjectCopy([...oldPlaceCopies, ...newPlaceCopies], loadLlcProject)).opened?.path
        : opened?.path;
      setWorking({ text: i18n.t('Opening clip'), quiet: true });
      try {
        await loadMedia({ filePath: relocation.mediaPath, projectPath, relocatedFrom: relocation.relocatedFrom });
      } finally {
        setWorking(undefined);
      }
    }, i18n.t('Failed to open file'));
  }, [closeExportResultDialog, customOutDir, loadMedia, projectFileLocation, relocateRecording, setWorking, userOpenFiles, withErrorHandling, workingRef]);

  const concatBatch = useCallback(() => {
    if (batchFiles.length < 2) {
      openFilesDialog();
      return;
    }

    setConcatDialogOpen(true);
  }, [batchFiles.length, openFilesDialog]);

  const togglePlaySelectedSegments = useCallback(
    () => togglePlay({
      resetPlaybackRate: true,
      requestPlaybackMode: 'play-selected-segments',
    }),
    [togglePlay],
  );
  const toggleLoopSelectedSegments = useCallback(
    () => togglePlay({
      resetPlaybackRate: true,
      requestPlaybackMode: 'loop-selected-segments',
    }),
    [togglePlay],
  );

  const copySegmentsToClipboard = useCallback(async () => {
    if (!isFileOpened || selectedSegments.length === 0) return;
    await mainApi.writeClipboardText(formatTsvHuman(selectedSegments));
  }, [isFileOpened, selectedSegments]);

  const showIncludeExternalStreamsDialog = useCallback(async () => {
    await withErrorHandling(async () => {
      const { canceled, filePaths } = await showOpenDialog({
        properties: ['openFile'],
        title: t('Include more tracks from other file'),
      });
      const [firstFilePath] = filePaths;
      if (canceled || firstFilePath == null) return;
      await addStreamSourceFile(firstFilePath);
    }, i18n.t('Failed to include track'));
  }, [addStreamSourceFile, t, withErrorHandling]);

  const toggleFullscreenVideo = useCallback(async () => {
    if (!screenfull.isEnabled) {
      console.warn('Fullscreen not allowed');
      return;
    }
    try {
      if (videoRef.current == null) {
        console.warn('No video tag to full screen');
        return;
      }
      invariant(videoContainerRef.current != null);
      await screenfull.toggle(videoContainerRef.current, {
        navigationUI: 'hide',
      });
    } catch (err) {
      console.error('Failed to toggle fullscreen', err);
    }
  }, [videoContainerRef, videoRef]);

  const onEditSegmentTags = useCallback(
    (index: number) => {
      setEditingSegmentTagsSegmentIndex(index);
      const seg = cutSegments[index];
      invariant(seg != null);
      setEditingSegmentTags(getSegmentTags(seg));
    },
    [cutSegments],
  );

  const editCurrentSegmentTags = useCallback(() => {
    onEditSegmentTags(currentSegIndexSafe);
  }, [currentSegIndexSafe, onEditSegmentTags]);

  const promptDownloadMediaUrlWrapper = useCallback(async () => {
    try {
      setWorking({ text: t('Downloading URL') });
      await withErrorHandling(async () => {
        const newCustomOutDir = await ensureWritableOutDir({
          outDir: customOutDir,
        });
        if (newCustomOutDir == null) {
          errorToast(i18n.t('Choose a folder under "Save exports to" in Settings first'));
          return;
        }
        const outPath = getDownloadMediaOutPath(
          newCustomOutDir,
          `downloaded-media-${Date.now()}.mkv`,
        );
        const downloaded = await promptDownloadMediaUrl(outPath);
        if (downloaded) await loadMedia({ filePath: outPath });
      }, i18n.t('Failed to download URL'));
    } finally {
      setWorking();
    }
  }, [
    customOutDir,
    ensureWritableOutDir,
    loadMedia,
    setWorking,
    t,
    withErrorHandling,
  ]);

  type MainKeyboardAction = Exclude<KeyboardAction, 'goToTimecodeDirect'>;

  const mainActions = useMemo(() => {
    async function exportYouTube() {
      if (!checkFileOpened()) return;
      await openYouTubeChaptersDialog(formatYouTube(cutSegments));
    }

    function seekRelAccelerated(amount: number) {
      seekRel(seekAccelerationRef.current * amount);
      seekAccelerationRef.current *= keyboardSeekAccFactor;
    }

    const ret: Record<MainKeyboardAction, () => void> = {
      // NOTE: Do not change these keys because users have bound keys by these names in their config files
      // For actions, see also KeyboardShortcuts.jsx
      togglePlayNoResetSpeed: () => togglePlay(),
      togglePlayResetSpeed: () => togglePlay({ resetPlaybackRate: true }),
      togglePlayOnlyCurrentSegment: () => togglePlay({
        resetPlaybackRate: true,
        requestPlaybackMode: 'play-segment-once',
      }),
      toggleLoopOnlyCurrentSegment: () => togglePlay({
        resetPlaybackRate: true,
        requestPlaybackMode: 'loop-segment',
      }),
      toggleLoopStartEndOnlyCurrentSegment: () => togglePlay({
        resetPlaybackRate: true,
        requestPlaybackMode: 'loop-segment-start-end',
      }),
      togglePlaySelectedSegments,
      toggleLoopSelectedSegments,
      play: () => play(),
      pause,
      reducePlaybackRate: () => userChangePlaybackRate(-1),
      reducePlaybackRateMore: () => userChangePlaybackRate(-1, 2),
      increasePlaybackRate: () => userChangePlaybackRate(1),
      increasePlaybackRateMore: () => userChangePlaybackRate(1, 2),
      timelineToggleComfortZoom,
      captureSnapshot,
      captureSnapshotAsCoverArt,
      captureSnapshotToClipboard,
      setCutStart,
      setCutEnd,
      cleanupFilesDialog,
      splitCurrentSegment: splitAtPlayhead,
      focusSegmentAtCursor,
      selectSegmentsAtCursor,
      increaseRotation,
      goToTimecode: () => goToTimecode(),
      seekBackwards: () => seekRelAccelerated(-1 * keyboardNormalSeekSpeed),
      seekBackwards2: () => seekRelAccelerated(-1 * keyboardSeekSpeed2),
      seekBackwards3: () => seekRelAccelerated(-1 * keyboardSeekSpeed3),
      seekForwards: () => seekRelAccelerated(keyboardNormalSeekSpeed),
      seekForwards2: () => seekRelAccelerated(keyboardSeekSpeed2),
      seekForwards3: () => seekRelAccelerated(keyboardSeekSpeed3),
      // The simple editor: Ctrl+← / → step one frame (1% of the view only looks like a frame when zoomed in), and
      // Alt+← / → go to the clip edge before or after. Advanced mode keeps LosslessCut's.
      seekBackwardsPercent: () => (simpleMode ? shortStep(-1) : seekRelPercent(-0.01)),
      seekForwardsPercent: () => (simpleMode ? shortStep(1) : seekRelPercent(0.01)),
      seekBackwardsKeyframe: () => (simpleMode ? seekClipEdge(-1) : seekClosestKeyframe(-1)),
      seekForwardsKeyframe: () => (simpleMode ? seekClipEdge(1) : seekClosestKeyframe(1)),
      seekPreviousFrame: () => shortStep(-1),
      seekNextFrame: () => shortStep(1),
      // The simple editor's ↑ / ↓ also show the clip they select, so I and O then act on the clip in view.
      jumpPrevSegment: () => jumpSeg({ rel: -1, ...(simpleMode && { seek: true as const }) }),
      jumpSeekPrevSegment: () => jumpSeg({ rel: -1, seek: true }),
      jumpNextSegment: () => jumpSeg({ rel: 1, ...(simpleMode && { seek: true as const }) }),
      jumpSeekNextSegment: () => jumpSeg({ rel: 1, seek: true }),
      jumpFirstSegment: () => jumpSeg({ abs: 0 }),
      jumpSeekFirstSegment: () => jumpSeg({ abs: 0, seek: true }),
      jumpLastSegment: () => jumpSeg({ abs: cutSegments.length - 1 }),
      jumpSeekLastSegment: () => jumpSeg({ abs: cutSegments.length - 1, seek: true }),
      jumpCutStart,
      jumpCutEnd,
      jumpTimelineStart,
      jumpTimelineEnd,
      timelineZoomIn: () => zoomRel(1),
      timelineZoomOut: () => zoomRel(-1),
      batchPreviousFile: () => batchFileJump(-1, false),
      batchNextFile: () => batchFileJump(1, false),
      batchOpenPreviousFile: () => batchFileJump(-1, true),
      // With no batch list (simple mode never shows one), the shelf's next clip, as the top bar's Next clip.
      batchOpenNextFile: () => (batchFiles.length === 0 ? openNextClip() : batchFileJump(1, true)),
      batchOpenSelectedFile,
      closeBatch,
      removeCurrentSegment: () => removeSegment(currentSegIndexSafe, true),
      removeSelectedClips,
      startOver,
      // In the simple editor Backspace deletes like Delete: a clip there never becomes a lone marker.
      removeCurrentCutpoint: () => (simpleMode ? removeSelectedClips() : removeSegment(currentSegIndexSafe)),
      undo: () => editHistoryOrder.undo(editHistories),
      redo: () => editHistoryOrder.redo(editHistories),
      labelCurrentSegment,
      addSegment,
      duplicateCurrentSegment,
      toggleSegmentSpeedControls,
      changeCurrentSegmentSpeed: () => editSegmentSpeed(currentSegIndexSafe),
      addTextOverlay: addTextOverlayNow,
      // The same key finishes, as Done does.
      // Its shortcut closes the crop editor again, like Done (keeping a zoom that's still settling).
      editCurrentSegmentCrop: () => {
        if (editingCropSegmentId == null) editSegmentCrop(currentSegIndexSafe);
        else if (cropFinishRef.current != null) cropFinishRef.current();
        else setEditingCropSegmentId(undefined);
      },
      toggleLastCommands,
      export: () => onExportPress(),
      quickExport: () => quickExport(),
      quickExportPreset1: () => quickExport(0),
      quickExportPreset2: () => quickExport(1),
      quickExportPreset3: () => quickExport(2),
      quickExportPreset4: () => quickExport(3),
      quickExportPreset5: () => quickExport(4),
      quickExportPreset6: () => quickExport(5),
      quickExportPreset7: () => quickExport(6),
      quickExportPreset8: () => quickExport(7),
      quickExportPreset9: () => quickExport(8),
      extractCurrentSegmentFramesAsImages,
      extractSelectedSegmentsFramesAsImages,
      reorderSegsByStartTime,
      invertAllSegments,
      fillSegmentsGaps,
      combineOverlappingSegments,
      combineSelectedSegments,
      createFixedDurationSegments,
      createNumSegments,
      createFixedByteSizedSegments,
      createRandomSegments,
      alignSegmentTimesToKeyframes,
      shuffleSegments,
      clearSegments,
      toggleSegmentsList,
      toggleStreamsSelector,
      extractAllStreams,
      convertFormatCurrentFile: () => userHtml5ifyCurrentFile(),
      convertFormatBatch,
      concatBatch,
      toggleKeyframeCutMode: () => toggleKeyframeCut(true),
      toggleCaptureFormat,
      toggleStripAudio,
      toggleStripVideo,
      toggleStripSubtitle,
      toggleStripThumbnail,
      toggleStripCurrentFilter: () => applyEnabledStreamsFilter(),
      toggleStripAll,
      toggleDarkMode,
      setStartTimeOffset: askStartTimeOffset,
      deselectAllSegments,
      selectAllSegments,
      selectOnlyCurrentSegment,
      editCurrentSegmentTags,
      toggleCurrentSegmentSelected,
      invertSelectedSegments,
      removeSelectedSegments,
      fixInvalidDuration: tryFixInvalidDuration,
      shiftAllSegmentTimes,
      increaseVolume: () => setPlaybackVolume((val) => Math.min(1, val + 0.07)),
      decreaseVolume: () => setPlaybackVolume((val) => Math.max(0, val - 0.07)),
      // Advanced mode only: the simple editor has no way to set the clock back.
      makeCursorTimeZero: () => { if (!simpleMode) setStartTimeOffset(-commandedTimeRef.current); },
      toggleMuted,
      copySegmentsToClipboard,
      reloadFile: () => setCacheBuster((v) => v + 1),
      quit: () => mainApi.quitApp(),
      closeCurrentFile: () => {
        closeFileWithConfirm();
      },
      exportYouTube,
      showStreamsSelector: handleShowStreamsSelectorClick,
      html5ify: () => userHtml5ifyCurrentFile({ ignoreRememberedValue: true }),
      openFilesDialog,
      openDirDialog,
      toggleSettings,
      openSendReportDialog: () => {
        openSendReportDialogWithState();
      },
      detectBlackScenes,
      detectSilentScenes,
      detectSceneChanges,
      readAllKeyframes,
      createSegmentsFromKeyframes,
      toggleWaveformMode,
      toggleShowThumbnails,
      toggleShowKeyframes,
      showIncludeExternalStreamsDialog,
      toggleFullscreenVideo,
      selectAllMarkers,
      selectSegmentsByLabel,
      selectSegmentsByExpr,
      labelSelectedSegments,
      mutateSegmentsByExpr,

      // also called from menu (note: no longer a toggle. Esc must be used to close it because it's a dialog now):
      toggleKeyboardShortcuts,
      generateOverviewWaveform,
    };

    return ret;
  }, [
    editingCropSegmentId,
    editSegmentSpeed,
    removeSelectedClips,
    startOver,
    batchFiles.length,
    openNextClip,
    simpleMode,
    editHistories,
    editHistoryOrder,
    togglePlaySelectedSegments,
    toggleLoopSelectedSegments,
    pause,
    timelineToggleComfortZoom,
    captureSnapshot,
    captureSnapshotAsCoverArt,
    captureSnapshotToClipboard,
    setCutStart,
    setCutEnd,
    cleanupFilesDialog,
    splitAtPlayhead,
    focusSegmentAtCursor,
    selectSegmentsAtCursor,
    increaseRotation,
    jumpCutStart,
    jumpCutEnd,
    jumpTimelineStart,
    jumpTimelineEnd,
    batchOpenSelectedFile,
    closeBatch,
    addSegment,
    duplicateCurrentSegment,
    toggleLastCommands,
    toggleSegmentSpeedControls,
    addTextOverlayNow,
    editSegmentCrop,
    extractCurrentSegmentFramesAsImages,
    extractSelectedSegmentsFramesAsImages,
    reorderSegsByStartTime,
    invertAllSegments,
    fillSegmentsGaps,
    combineOverlappingSegments,
    combineSelectedSegments,
    createFixedDurationSegments,
    createNumSegments,
    createFixedByteSizedSegments,
    createRandomSegments,
    alignSegmentTimesToKeyframes,
    shuffleSegments,
    clearSegments,
    toggleSegmentsList,
    toggleStreamsSelector,
    extractAllStreams,
    convertFormatBatch,
    concatBatch,
    toggleCaptureFormat,
    toggleStripAudio,
    toggleStripVideo,
    toggleStripSubtitle,
    toggleStripThumbnail,
    toggleStripAll,
    toggleDarkMode,
    askStartTimeOffset,
    deselectAllSegments,
    selectAllSegments,
    selectOnlyCurrentSegment,
    editCurrentSegmentTags,
    toggleCurrentSegmentSelected,
    invertSelectedSegments,
    removeSelectedSegments,
    tryFixInvalidDuration,
    shiftAllSegmentTimes,
    toggleMuted,
    copySegmentsToClipboard,
    handleShowStreamsSelectorClick,
    openFilesDialog,
    openDirDialog,
    toggleSettings,
    detectBlackScenes,
    detectSilentScenes,
    detectSceneChanges,
    readAllKeyframes,
    createSegmentsFromKeyframes,
    toggleWaveformMode,
    toggleShowThumbnails,
    toggleShowKeyframes,
    showIncludeExternalStreamsDialog,
    toggleFullscreenVideo,
    selectAllMarkers,
    selectSegmentsByLabel,
    selectSegmentsByExpr,
    labelSelectedSegments,
    mutateSegmentsByExpr,
    toggleKeyboardShortcuts,
    generateOverviewWaveform,
    checkFileOpened,
    cutSegments,
    seekRel,
    keyboardSeekAccFactor,
    togglePlay,
    play,
    userChangePlaybackRate,
    goToTimecode,
    keyboardNormalSeekSpeed,
    keyboardSeekSpeed2,
    keyboardSeekSpeed3,
    seekRelPercent,
    seekClosestKeyframe,
    seekClipEdge,
    shortStep,
    jumpSeg,
    zoomRel,
    batchFileJump,
    removeSegment,
    currentSegIndexSafe,
    labelCurrentSegment,
    onExportPress,
    quickExport,
    userHtml5ifyCurrentFile,
    toggleKeyframeCut,
    applyEnabledStreamsFilter,
    setPlaybackVolume,
    commandedTimeRef,
    closeFileWithConfirm,
    openSendReportDialogWithState,
  ]);

  const getKeyboardAction = useCallback(
    (action: MainKeyboardAction) => mainActions[action],
    [mainActions],
  );

  const keyUpActions = useMemo(() => {
    function seekReset() {
      seekAccelerationRef.current = 1;
    }
    return {
      seekBackwards: () => seekReset(),
      seekBackwards2: () => seekReset(),
      seekBackwards3: () => seekReset(),
      seekForwards: () => seekReset(),
      seekForwards2: () => seekReset(),
      seekForwards3: () => seekReset(),
    };
  }, []);

  const { keyboardLayoutMap, updateKeyboardLayout } = useKeyboard({
    keyBindings,
    keyUpActions,
    getKeyboardAction,
    closeExportConfirm,
    exportConfirmOpen,
  });

  useEffect(() => {
    // eslint-disable-next-line unicorn/prefer-add-event-listener
    document.ondragover = dragPreventer;
    // eslint-disable-next-line unicorn/prefer-add-event-listener
    document.ondragend = dragPreventer;

    electron.ipcRenderer.send('renderer-ready');
  }, []);

  useEffect(() => {
    electron.ipcRenderer.send(
      'setAskBeforeClose',
      askBeforeClose && isFileOpened,
    );
  }, [askBeforeClose, isFileOpened]);

  const extractSingleStream = useCallback(
    async (index: number) => {
      if (!filePath) return;

      if (workingRef.current) return;
      try {
        setWorking({ text: i18n.t('Extracting track') });
        // setStreamsSelectorShown(false);
        const [firstExtractedPath] = await extractStreams({
          customOutDir,
          streams: mainStreams.filter((s) => s.index === index),
        });
        if (!hideAllNotifications && firstExtractedPath != null) {
          showOsNotification(i18n.t('Track has been extracted'));
          openExportFinishedDialog({
            filePath: firstExtractedPath,
            children: i18n.t('Track has been extracted'),
          });
        }
      } catch (err) {
        showOsNotification(i18n.t('Failed to extract track'));

        if (err instanceof RefuseOverwriteError) {
          showRefuseToOverwrite();
        } else if (err instanceof UserFacingError) {
          errorToast(err.message);
        } else {
          errorToast(i18n.t('Failed to extract track'));
          console.error('Failed to extract track', err);
        }
      } finally {
        setWorking(undefined);
      }
    },
    [
      customOutDir,
      extractStreams,
      filePath,
      hideAllNotifications,
      mainStreams,
      openExportFinishedDialog,
      setWorking,
      showOsNotification,
      workingRef,
    ],
  );

  const batchFilePaths = useMemo(
    () => batchFiles.map((f) => f.path),
    [batchFiles],
  );

  // Damaged frames (see damageRecovery.ts): reload the player and start again at the next keyframe that shows, hopping
  // on if that one is damaged too. Playing carries on from there; paused, the playhead stays where the user put it.
  const damageBudgetRef = useRef(createRecoveryBudget());
  const recoverFromDamage = useCallback(async (path: string, streamIndex: number) => {
    const video = videoRef.current;
    if (video == null || recoveringRef.current != null || !damageBudgetRef.current.take(performance.now())) return false;
    recoveringRef.current = video.currentSrc;
    const source = video.currentSrc;
    const errorTime = video.currentTime;
    const wasPlaying = playingRef.current;
    try {
      const keyframes = await readKeyframesAroundTime({ filePath: path, streamIndex, aroundTime: errorTime + 4, window: 10 })
        .then((frames) => frames.map((frame) => frame.time), () => []);
      for (const time of getResumeTimes({ keyframes, errorTime, duration: video.duration })) {
        // Another recording opened meanwhile: not ours to touch.
        if (video.currentSrc !== source) return true;
        // eslint-disable-next-line no-await-in-loop
        if (await reloadAt(video, time)) {
          if (video.currentSrc !== source) return true;
          damagedStretchesRef.current = addDamagedStretch(damagedStretchesRef.current, { from: errorTime, to: time });
          console.log('Carried on after damaged frames', { from: errorTime, to: time });
          if (wasPlaying) {
            setPlayerTime(time);
            await video.play().catch(() => undefined);
          }
          return true;
        }
      }
      if (video.currentSrc !== source) return true;
      // Nothing after it shows either: back to how the editor was before the error, for the old fallback.
      if (wasPlaying) {
        setCommandedTime(errorTime);
        setPlaying(false);
      }
      return false;
    } finally {
      recoveringRef.current = undefined;
    }
  }, [damagedStretchesRef, playingRef, setCommandedTime, setPlayerTime, setPlaying, videoRef]);
  useEffect(() => damageBudgetRef.current.reset(), [filePath]);

  const onVideoError = useCallback(async () => {
    const error = videoRef.current?.error;
    if (!error) return;
    if (!fileUri) return; // Probably MEDIA_ELEMENT_ERROR: Empty src attribute
    // A reload of our own, on its way past damaged frames: it reports its own errors.
    if (isRecovering()) return;

    console.error('onVideoError', error.message, error.code);

    // A decode error in a recording that has already shown its picture is a few damaged frames, not a format the
    // player can't handle: carry on from the next keyframe, without a message or a slow preview.
    if (
      error.code === 3 && !usingPreviewFile && !compatPlayerEnabled && filePath != null && videoLoadedRef.current.path === filePath
      && activeVideoStream != null && await recoverFromDamage(filePath, activeVideoStream.index)
    ) return;

    try {
      const PIPELINE_ERROR_READ = 2; // e.g. file has been moved after opening https://github.com/mifi/lossless-cut/issues/2423
      const PIPELINE_ERROR_DECODE = 3; // This usually happens when the user presses play or seeks, but the video is not actually playable. To reproduce: "RX100VII PCM audio timecode.MP4" or see https://github.com/mifi/lossless-cut/issues/804
      const MEDIA_ERR_SRC_NOT_SUPPORTED = 4; // Test: issue-668-3.20.1.m2ts - NOTE: DEMUXER_ERROR_COULD_NOT_OPEN and DEMUXER_ERROR_NO_SUPPORTED_STREAMS is also 4

      if (
        (// MEDIA_ERR_SRC_NOT_SUPPORTED generally means we need to convert to supported format,
          (error.code === MEDIA_ERR_SRC_NOT_SUPPORTED
          // _however_ this error can also happen half way into playback if the file has some corruption
          // but in that case we also get: "DEMUXER_ERROR_COULD_NOT_PARSE: FFmpegDemuxer: PTS is not defined 4"
          // and we don't want to auto convert in that case:
          && !error.message?.startsWith('DEMUXER_ERROR_COULD_NOT_PARSE'))
          || error.code === PIPELINE_ERROR_DECODE)
        && !usingPreviewFile // if we are already using preview file, we shouldn't try to do it again
        && filePath
        && !(
          error.code === MEDIA_ERR_SRC_NOT_SUPPORTED
          && error.message?.startsWith('DEMUXER_ERROR_COULD_NOT_PARSE')
        )
      ) {
        if (workingRef.current) return;
        try {
          setWorking({ text: i18n.t('Converting to supported format') });

          console.log('Trying to convert to supported format');

          // A valid duration is needed to create a html5ified dummy (`fastest`).
          if (
            !isDurationValid(parseFfprobeDuration(mainFileFormat?.duration))
          ) {
            throw new UserFacingError(i18n.t('Invalid duration'));
          }

          if (hasVideo || hasAudio) {
            await html5ifyAndLoadWithPreferences(
              customOutDir,
              filePath,
              'fastest',
              hasVideo,
              hasAudio,
              parseFfprobeDuration(mainFileFormat?.duration),
            );
            showNotNativelySupportedMessage();
          }
        } catch (err) {
          if (err instanceof UserFacingError) {
            throw err;
          }
          console.error(err);
          showPlaybackFailedMessage();
        } finally {
          setWorking(undefined);
        }
      } else if (error.code === PIPELINE_ERROR_READ) {
        // file is not readable or was removed
        getSwal().toast.fire({
          icon: 'error',
          timer: 10000,
          text: i18n.t('Failed to read file. Perhaps it has been moved?'),
        });
      }
    } catch (err) {
      toastError(err);
    }
  }, [
    videoRef,
    isRecovering,
    fileUri,
    usingPreviewFile,
    filePath,
    workingRef,
    setWorking,
    mainFileFormat?.duration,
    hasVideo,
    hasAudio,
    html5ifyAndLoadWithPreferences,
    customOutDir,
    showNotNativelySupportedMessage,
    compatPlayerEnabled,
    activeVideoStream,
    recoverFromDamage,
  ]);

  const onVideoFocus = useCallback<FocusEventHandler<HTMLVideoElement>>((e) => {
    // prevent video element from stealing focus in fullscreen mode https://github.com/mifi/lossless-cut/issues/543#issuecomment-1868167775
    e.target.blur();
  }, []);

  // A click on the picture lets go of a selected text there, as on a design tool's canvas, instead of playing.
  const onVideoClick = useCallback(() => {
    const time = getRelevantTime();
    if (selectedOverlayId != null && overlayClips.some((overlayClip) => overlayClip.overlayId === selectedOverlayId && isOverlayActiveAtTime(overlayClip, time))) {
      setSelectedOverlayId(undefined);
      return;
    }
    togglePlay();
  }, [getRelevantTime, overlayClips, selectedOverlayId, togglePlay]);

  const tryExportEdlFile = useCallback(
    async (type: EdlExportType) => {
      if (!checkFileOpened() || selectedSegments.length === 0) return;
      await withErrorHandling(async () => {
        await exportEdlFile({
          type,
          cutSegments: selectedSegments,
          customOutDir,
          filePath,
          getFrameCount,
          customTagsByFile,
          paramsByStreamId,
          overlayClips,
          cropShape,
          sounds,
        });
      }, i18n.t('Failed to export project'));
    },
    [
      checkFileOpened,
      cropShape,
      customOutDir,
      customTagsByFile,
      filePath,
      getFrameCount,
      overlayClips,
      paramsByStreamId,
      selectedSegments,
      sounds,
      withErrorHandling,
    ],
  );

  const importEdlFile = useCallback(
    async (type: EdlImportType) => {
      if (!checkFileOpened()) return;

      await withErrorHandling(async () => {
        const edl = await askForEdlImport({
          type,
          fps: detectedFps,
          fileDuration,
        });
        if (edl.length > 0) {
          loadCutSegments({
            segments: edl,
            append: true,
            clampDuration: fileDuration,
          });
        }
      }, i18n.t('Failed to import project file'));
    },
    [
      checkFileOpened,
      detectedFps,
      fileDuration,
      loadCutSegments,
      withErrorHandling,
    ],
  );

  // What the menus and the HTTP API can run, by name. Subscribed once (there are over a hundred, and they change with every
  // edit); each runs the latest.
  const [mainActionNames] = useState(() => Object.keys(mainActions));
  const { runNamedAction, handleActionError, openDroppedFiles } = useStableHandlers({
    runNamedAction: async (action: string, args: unknown[]) => {
      // actions with arguments:
      // todo separate actions per type and move them into mainActions? https://github.com/mifi/lossless-cut/issues/254#issuecomment-932649424
      switch (action) {
        case 'openFiles': {
          await userOpenFiles(openFilesActionArgsSchema.parse(args)[0].map((p) => resolvePathIfNeeded(p)));
          break;
        }
        case 'goToTimecodeDirect': {
          await goToTimecodeDirect(...goToTimecodeDirectArgsSchema.parse(args));
          break;
        }
        case 'importEdlFile': {
          await (importEdlFile as (...args2: unknown[]) => Promise<void>)(...args);
          break;
        }
        case 'exportEdlFile': {
          await (tryExportEdlFile as (...args2: unknown[]) => Promise<void>)(...args);
          break;
        }
        case 'promptDownloadMediaUrl': {
          await (promptDownloadMediaUrlWrapper as (...args2: unknown[]) => Promise<void>)(...args);
          break;
        }
        default: {
          // all main actions (no arguments):
          mainActions[action as keyof typeof mainActions]();
        }
      }
    },
    handleActionError: (err: unknown) => handleError({ err }),
    openDroppedFiles: (filePaths: string[]) => { userOpenFiles(filePaths); },
  });
  useEffect(() => {
    const names = ['openFiles', 'goToTimecodeDirect', 'importEdlFile', 'exportEdlFile', 'promptDownloadMediaUrl', ...mainActionNames];

    async function tryApiAction(
      event: IpcRendererEvent,
      { id, action, args }: ApiActionRequest,
    ) {
      console.log('API action:', action, args);
      try {
        if (!names.includes(action)) throw new Error(`Action not found: ${action}`);
        // todo validate arguments
        await runNamedAction(action, args ?? []);
      } catch (err) {
        console.error(err);
      } finally {
        // todo correlation ids
        event.sender.send('apiActionResponse', { id });
      }
    }

    const ipcActions = names.map(
      (name) => [
        name,
        (_event: IpcRendererEvent, ...args: unknown[]) => { runNamedAction(name, args).catch(handleActionError); },
      ] as const,
    );

    ipcActions.forEach(([key, action]) => electron.ipcRenderer.on(key, action));
    electron.ipcRenderer.on('apiAction', tryApiAction);

    return () => {
      ipcActions.forEach(([key, action]) => electron.ipcRenderer.off(key, action));
      electron.ipcRenderer.off('apiAction', tryApiAction);
    };
  }, [handleActionError, mainActionNames, runNamedAction]);

  // Edit > Undo/Redo (see menu.ts): typing in a focused text field, otherwise the editor's changes.
  useEffect(() => {
    function onEditMenuUndoRedo(_event: IpcRendererEvent, command: 'undo' | 'redo') {
      const focused = document.activeElement;
      const isTextField = (focused instanceof HTMLInputElement && ['text', 'search', 'url', 'tel', 'email', 'password', 'number'].includes(focused.type))
        || focused instanceof HTMLTextAreaElement
        || (focused instanceof HTMLElement && focused.isContentEditable);
      if (isTextField) document.execCommand(command);
      else if (command === 'undo') editHistoryOrder.undo(editHistories);
      else editHistoryOrder.redo(editHistories);
    }
    electron.ipcRenderer.on('editMenuUndoRedo', onEditMenuUndoRedo);
    return () => { electron.ipcRenderer.off('editMenuUndoRedo', onEditMenuUndoRedo); };
  }, [editHistories, editHistoryOrder]);

  const handleBatchFilesDrop = useCallback<DragEventHandler<HTMLDivElement>>(
    async (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      if (!ev.dataTransfer) return;
      await withErrorHandling(async () => {
        const filePaths = [...ev.dataTransfer.files].map((f) => electron.webUtils.getPathForFile(f));
        await mainApi.focusWindow();
        batchLoadPaths(filePaths, true);
      });
    },
    [batchLoadPaths, withErrorHandling],
  );

  const handleStreamSourceFileDrop = useCallback<
    DragEventHandler<HTMLDivElement>
  >(
    async (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      if (!ev.dataTransfer) return;
      await withErrorHandling(async () => {
        const filePaths = [...ev.dataTransfer.files].map((f) => electron.webUtils.getPathForFile(f));
        if (filePaths.length !== 1) return;
        await mainApi.focusWindow();
        addStreamSourceFile(filePaths[0]!);
      });
    },
    [addStreamSourceFile, withErrorHandling],
  );

  useEffect(() => {
    async function onDrop(ev: DragEvent) {
      ev.preventDefault();
      if (!ev.dataTransfer || isSelfFileDrag()) return;
      const filePaths = [...ev.dataTransfer.files]
        .map((f) => electron.webUtils.getPathForFile(f))
        .filter(Boolean);
      if (filePaths.length === 0) return;
      await mainApi.focusWindow();
      openDroppedFiles(filePaths);
    }
    const element = appDropRef.current;
    element?.addEventListener('drop', onDrop);
    return () => element?.removeEventListener('drop', onDrop);
  }, [openDroppedFiles]);

  // Show where a dragged file will go: the overlay while a clip is open, the welcome screen's drop card otherwise.
  useEffect(() => {
    const element = appDropRef.current;
    if (element == null) return undefined;
    // `dragover` keeps firing while a file hovers the window; when it stops (left the window, Esc, dropped),
    // the overlay goes away even if no `dragleave` arrives.
    let hideTimeout: ReturnType<typeof setTimeout> | undefined;
    const end = () => {
      clearTimeout(hideTimeout);
      setFileDragActive(false);
    };
    const onDragOver = (ev: DragEvent) => {
      if (!ev.dataTransfer?.types.includes('Files') || isSelfFileDrag()) return;
      setFileDragActive(true);
      clearTimeout(hideTimeout);
      hideTimeout = setTimeout(end, 350);
    };
    const onDragLeave = (ev: DragEvent) => {
      // relatedTarget is null when the pointer leaves the window.
      if (ev.relatedTarget == null) end();
    };
    element.addEventListener('dragenter', onDragOver);
    element.addEventListener('dragover', onDragOver);
    element.addEventListener('dragleave', onDragLeave);
    element.addEventListener('drop', end, true);
    return () => {
      clearTimeout(hideTimeout);
      element.removeEventListener('dragenter', onDragOver);
      element.removeEventListener('dragover', onDragOver);
      element.removeEventListener('dragleave', onDragLeave);
      element.removeEventListener('drop', end, true);
    };
  }, []);

  useEffect(() => {
    function onDrop(ev: DragEvent) {
      // default drop handler to prevent new electron window from popping up https://github.com/electron/electron/issues/39839
      ev.preventDefault();
    }
    document.body.addEventListener('drop', onDrop);
    return () => document.body.removeEventListener('drop', onDrop);
  }, []);

  const renderOutFmt = useCallback(
    (style: CSSProperties) => (
      <OutputFormatSelect
        style={style}
        detectedFileFormat={detectedFileFormat}
        fileFormat={fileFormat}
        onOutputFormatUserChange={onOutputFormatUserChange}
      />
    ),
    [detectedFileFormat, fileFormat, onOutputFormatUserChange],
  );

  // Which encoders work is checked in the background once a clip has opened, so an export doesn't wait for it:
  // after its filmstrip and waveform, while the video is paused (or at most 30 s on); advanced mode's lanes aren't
  // tracked, so a while after.
  useEffect(() => {
    if (filePath == null) return undefined;
    const timer = setTimeout(prefetchEncoderCapabilities, openWorkPending || playing ? 30_000 : (simpleMode ? 1500 : 8000));
    return () => clearTimeout(timer);
  }, [filePath, openWorkPending, playing, simpleMode]);
  const openWorkPendingRef = useRef(openWorkPending);
  useEffect(() => {
    openWorkPendingRef.current = openWorkPending;
  }, [openWorkPending]);

  // The shortcuts list's code, once the start is over and the page is idle, so its first opening doesn't wait to load it.
  useEffect(() => {
    let idle: number | undefined;
    const timer = setTimeout(() => {
      idle = requestIdleCallback(() => { loadKeyboardShortcuts().catch(() => undefined); }, { timeout: 5000 });
    }, 4000);
    return () => {
      clearTimeout(timer);
      if (idle != null) cancelIdleCallback(idle);
    };
  }, []);

  // The first start with a new FFmpeg (or ClipPress, or graphics driver): FFmpeg is warmed up and its encoders checked
  // in the background while the start screen shows, so the first clip opened doesn't wait for its first slow runs. A
  // recording that's opening goes first (at most 30 s): from its first probe ("working", set before the file is known)
  // to its filmstrip and waveform.
  useEffect(() => {
    const waitUntil = Date.now() + 30_000;
    const whenIdle = async () => {
      while ((workingRef.current || openWorkPendingRef.current) && Date.now() < waitUntil) {
        // eslint-disable-next-line no-await-in-loop
        await new Promise((resolve) => { setTimeout(resolve, 500); });
      }
    };
    const timer = setTimeout(() => {
      prepareNewFfmpeg(whenIdle).catch((error: unknown) => console.warn('Could not prepare FFmpeg', error));
    }, 2000);
    return () => clearTimeout(timer);
    // workingRef is a ref (useLoading's useRef): the same object for the app's life, so this still runs once.
  }, [workingRef]);

  // FFmpeg's self-check starts two processes; at launch it waits a moment, and for the first file to open (its
  // filmstrip and waveform, at most 30 s), so it doesn't compete with that (a broken FFmpeg shows up then anyway).
  // A changed FFmpeg path is checked at once.
  const startupCheckedRef = useRef(false);
  useEffect(() => {
    let cancelled = false;
    const check = async () => {
      startupCheckedRef.current = true;
      const info = await runStartupCheck({
        onError: ({ title, message }) => setGenericError({ title, err: message }),
      });
      if (!cancelled) setFfmpegInfo(info);
    };
    const delay = startupCheckedRef.current ? 0 : 3000;
    const waitUntil = Date.now() + 30_000;
    let timer = setTimeout(function run() {
      // At launch, a recording that's opening goes first.
      if (!startupCheckedRef.current && openWorkPendingRef.current && Date.now() < waitUntil) {
        timer = setTimeout(run, 500);
        return;
      }
      check();
    }, delay);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [customFfPath, setGenericError]);

  const appContext = useMemo<AppContextType>(
    () => ({
      working,
      setWorking,
      handleError,
      showGenericDialog,
      confirmDialog,
      keyboardLayoutMap,
      updateKeyboardLayout,
    }),
    [
      confirmDialog,
      handleError,
      keyboardLayoutMap,
      setWorking,
      showGenericDialog,
      updateKeyboardLayout,
      working,
    ],
  );

  const showLeftBar = batchFiles.length > 0;

  // Stable props for memoised children: a new object or arrow each render would re-render them every time
  // anything in the editor changes.
  const shelfProps = useMemo(() => ({
    folder: shelfFolder,
    queue: shelf.queue,
    currentPath: filePath,
    nextPath: nextClip?.path,
    caseInsensitive: isWindows || isMac,
    order: shelfOrder,
    onOrderChange: setShelfOrder,
    onOpen: openShelfClip,
    onChooseFolder: chooseShelfFolder,
    thumbnails: thumbnailStore,
    // Without automatic saving, opening the others would drop the open recording's unsaved edits.
    onExportEdited: autoSaveProjectFile ? startEditedBatch : undefined,
  }), [autoSaveProjectFile, chooseShelfFolder, filePath, nextClip?.path, openShelfClip, setShelfOrder, shelf.queue, shelfFolder, shelfOrder, startEditedBatch, thumbnailStore]);
  // The audio track's one Track volume is "the whole recording, in the export": with a second track in the recording
  // (OBS's game + mic, say) that only plays in the export, it changes that one too, not just the track you hear.
  const setTrackVolume = useCallback((streamId: number, audioGainDb: number) => {
    if (filePath == null) return;
    if (previewAudioGainControls.length !== 1) {
      updateAudioGainForStream(streamId, audioGainDb);
      return;
    }
    // Every track in one change, so a drag is one undo step and Ctrl+Z puts them all back together.
    setParamsByStreamId(produce((draft: ParamsByStreamId) => {
      if (!draft.has(filePath)) draft.set(filePath, new Map());
      const fileMap = draft.get(filePath);
      invariant(fileMap != null);
      for (const stream of audioStreams) {
        if (!fileMap.has(stream.index)) fileMap.set(stream.index, {});
        const params = fileMap.get(stream.index);
        invariant(params != null);
        params.audioGainDb = audioGainDb === defaultAudioGainDb ? undefined : audioGainDb;
      }
    }), { coalesceKey: `stream:${filePath}:track-volume` });
  }, [audioStreams, filePath, previewAudioGainControls.length, setParamsByStreamId, updateAudioGainForStream]);
  const audioHeader = useMemo(() => (
    <AudioTrackHeader
      previewVolume={playbackVolume}
      onPreviewVolumeChange={setPlaybackVolume}
      onTogglePreviewMuted={toggleMuted}
      gainControls={previewAudioGainControls}
      onGainChange={setTrackVolume}
    />
  ), [playbackVolume, previewAudioGainControls, setPlaybackVolume, setTrackVolume, toggleMuted]);
  const editCurrentSegmentCrop = useCallback(() => editSegmentCrop(currentSegIndexSafe), [currentSegIndexSafe, editSegmentCrop]);
  const closeConcatDialog = useCallback(() => setConcatDialogOpen(false), []);
  const onGenericDialogOpenChange = useCallback((open: boolean) => { if (!open) closeGenericDialog(); }, [closeGenericDialog]);
  const onErrorDialogOpenChange = useCallback((open: boolean) => { if (!open) setGenericError(undefined); }, [setGenericError]);
  const closeKeyboardShortcuts = useCallback(() => {
    setKeyboardShortcutsVisible(false);
    setKeyboardShortcutsView(undefined);
  }, [setKeyboardShortcutsVisible]);
  // Stable, so the shortcuts list (memo) doesn't render again with every App render now that it stays mounted.
  const openShortcutSettings = useCallback(() => {
    closeKeyboardShortcuts();
    setSettingsCategory('shortcuts');
    setSettingsVisible(true);
  }, [closeKeyboardShortcuts]);

  function renderSubtitles() {
    if (!activeSubtitle) return null;
    return (
      <track
        default
        kind="subtitles"
        label={activeSubtitle.lang}
        srcLang="en"
        src={activeSubtitle.url}
      />
    );
  }

  // throw new Error('Test error boundary');

  const baseColorStyle = useMemo(
    () => ({
      color: 'var(--gray-12)',
      background: 'var(--gray-1)',
      colorScheme: darkMode ? 'only dark' : 'only light',
    }),
    [darkMode],
  );

  const rootClass = useMemo(
    () => [
      darkMode ? 'dark-theme' : 'light-theme',
      ...(prefersReducedMotion ? ['no-animations'] : []),
    ].join(' '),
    [darkMode, prefersReducedMotion],
  );

  const rootStyle = useMemo<CSSProperties>(
    () => ({
      ...baseColorStyle,
      display: 'flex',
      flexDirection: 'column',
      height: '100vh',
      transition: darkModeTransition,
      background: 'var(--cp-app-bg)',
    }),
    [baseColorStyle],
  );

  return (
    <MotionConfig reducedMotion={prefersReducedMotion ? 'always' : 'never'}>
      <AppContext.Provider value={appContext}>
        <SegColorsContext.Provider value={segColorsContext}>
          <UserSettingsContext.Provider value={userSettingsContext}>
            <div ref={appDropRef} className={rootClass} style={rootStyle} id="app-root">
              <AppChrome keyBindingByAction={keyBindingByAction} onGoHome={isFileOpened ? goHome : undefined} />

              {isFileOpened && (
                <TopMenu
                  key={filePath}
                  filePath={filePath}
                  currentClipName={currentClipName}
                  onCurrentClipNameChange={setCurrentClipName}
                  toggleSettings={toggleSettings}
                  numStreamsToCopy={numStreamsToCopy}
                  numStreamsTotal={numStreamsTotal}
                  setStreamsSelectorShown={setStreamsSelectorShown}
                  onOpenFiles={openFilesDialog}
                  onShelfShown={refreshShelf}
                  shelf={shelfProps}
                  nextClipName={offeredNextClip?.name}
                  onOpenNextClip={openNextClip}
                  nextClipKeys={keyBindingByAction['batchOpenNextFile']?.keys}
                  exportKeys={keyBindingByAction['export']?.keys}
                  onExportPress={onExportPress}
                  onQuickExportPress={quickExport}
                  segmentsToExport={segmentsToExport}
                />
              )}

              <div className={styles['mainArea']}>
                {!showRightBar && clipsPanelGone && isFileOpened && filePath != null && (
                  <ClipsPanelTab label={simpleMode ? t('Show clips') : t('Show sidebar')} keys={keyBindingByAction['toggleSegmentsList']?.keys} onClick={toggleSegmentsList} />
                )}
                <AnimatePresence>
                  {showLeftBar && isFileOpened && (
                    <BatchFilesList
                      selectedBatchFiles={selectedBatchFiles}
                      filePath={filePath}
                      width={leftBarWidth}
                      batchFiles={batchFiles}
                      setBatchFiles={setBatchFiles}
                      onBatchFileSelect={onBatchFileSelect}
                      batchListRemoveFile={batchListRemoveFile}
                      closeBatch={closeBatch}
                      onMergeFilesClick={concatBatch}
                      onBatchConvertToSupportedFormatClick={convertFormatBatch}
                      onDrop={handleBatchFilesDrop}
                      tipKeys={batchTipKeys}
                    />
                  )}
                </AnimatePresence>

                <div className={styles['workspaceColumn']}>
                  {!isFileOpened ? (
                    <div className={styles['emptyStateShell']}>
                      <NoFileLoaded
                        onClick={openFilesDialog}
                        onOpenFolderClick={openDirDialog}
                        keyBindingByAction={keyBindingByAction}
                        dragging={fileDragActive && !working}
                        showSteps={recentFiles.length === 0 && nextClip == null && !(clipsFolderClips.clips?.length)}
                      >
                        {nextClip != null && (
                          <ShelfUpNext
                            file={nextClip}
                            thumbnails={thumbnailStore}
                            onOpen={openShelfClip}
                          />
                        )}
                        <ClipsFolderList
                          folder={clipsFolder}
                          clips={clipsFolderClips.clips}
                          thumbnails={thumbnailStore}
                          onOpen={openShelfClip}
                          offer={recorderFolderOffer}
                          // Taken once is enough: unlinking it later in Settings doesn't bring the offer back.
                          onTakeOffer={() => {
                            if (recorderFolderOffer == null) return;
                            setClipsFolder(recorderFolderOffer.path);
                            setClipsFolderOfferDismissed(true);
                          }}
                          onDismissOffer={() => setClipsFolderOfferDismissed(true)}
                        />
                        <RecentFiles
                          files={recentFiles}
                          customOutDir={customOutDir}
                          onOpen={openRecentFile}
                          wasExported={wasExportedSource}
                          thumbnails={thumbnailStore}
                          onRemove={(path) => setRecentFiles((list) => removeRecentFile(list, path, isWindows || isMac))}
                          onForget={forgetRecentFiles}
                          onClear={() => setRecentFiles([])}
                        />
                      </NoFileLoaded>
                    </div>
                  ) : (
                    <Fragment key={filePath}>
                      <div
                        className={styles['previewCard']}
                        ref={videoContainerRef}
                      >
                        <div
                          className="no-user-select"
                          style={{
                            position: 'absolute',
                            top: 0,
                            left: 0,
                            right: 0,
                            bottom: 0,
                            visibility:
                              !hasVideo || bigWaveformEnabled
                                ? 'hidden'
                                : undefined,
                          }}
                          onWheel={onTimelineWheel}
                        >
                          <SegmentCropPreview
                            videoWidth={activeVideoStream?.width ?? 1920}
                            videoHeight={activeVideoStream?.height ?? 1080}
                            rotation={effectiveRotation}
                            crop={previewCrop}
                            editing={editingCropSegment != null && !bigWaveformEnabled}
                            clipLabel={editingCropSegment != null ? (editingCropSegment.name || t('Clip {{number}}', { number: currentSegIndexSafe + 1 })) : undefined}
                            onChange={changeSegmentCrop}
                            onDone={() => setEditingCropSegmentId(undefined)}
                            doneKeys={keyBindingByAction['editCurrentSegmentCrop']?.keys}
                            finishRef={cropFinishRef}
                            keysBlocked={exportConfirmOpen || streamsSelectorShown || settingsVisible || keyboardShortcutsVisible}
                            shape={cropShape}
                            shapeOptions={cropShapeOptions}
                            onShapeChange={changeCropShape}
                            onMagnify={addMagnify}
                            frameContent={editingCropSegment != null && activeVideoStream?.width != null && activeVideoStream.height != null && (
                              // The export crops first and then draws the texts, so while cropping they sit in the frame.
                              <TextOverlayEditor
                                readOnly
                                overlayClips={overlayClips}
                                selectedOverlayId={undefined}
                                timeStore={timeStore}
                                videoWidth={textFrame?.width ?? activeVideoStream.width}
                                videoHeight={textFrame?.height ?? activeVideoStream.height}
                                rotation={textFrame?.rotation}
                              />
                            )}
                          >
                            {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
                            <video
                              className={styles['video']}
                              tabIndex={-1}
                              muted={previewMuted || compatPlayerEnabled}
                              ref={videoRef}
                              style={videoStyle}
                              src={fileUri}
                              onPlay={() => { if (!isRecovering()) onStartPlaying(); }}
                              onPause={() => { if (!isRecovering()) onStopPlaying(); }}
                              onAbort={() => { if (isRecovering()) return; setVideoBusy(false); onVideoAbort(); }}
                              onDurationChange={onDurationChange}
                              onLoadedMetadata={() => setSegmentPreviewSpeed(previewSegmentSpeed)}
                              onTimeUpdate={onTimeUpdate}
                              onError={() => { setVideoBusy(false); onVideoError(); }}
                              onClick={onVideoClick}
                              onDoubleClick={toggleFullscreenVideo}
                              onFocusCapture={onVideoFocus}
                              onSeeked={onSeeked}
                              onLoadStart={() => {
                                if (isRecovering()) return;
                                setVideoBusy(true);
                                // A new load, even of the same recording: its first frame is waited for again.
                                onVideoLoaded(undefined);
                              }}
                              onWaiting={() => setVideoBusy(true)}
                              onLoadedData={() => {
                                setVideoBusy(false);
                                onVideoLoaded(filePath);
                                if (playOnOpen && filePath != null && autoPlayedPathRef.current !== filePath) {
                                  autoPlayedPathRef.current = filePath;
                                  play();
                                }
                                // For measuring how fast a file opens (read by tests; costs nothing).
                                performance.mark('clippress:video-loaded');
                              }}
                              onCanPlay={() => setVideoBusy(false)}
                              onPlaying={() => setVideoBusy(false)}
                              onEmptied={() => setVideoBusy(false)}
                            >
                              {renderSubtitles()}
                            </video>

                            <PreviewSpinner busy={videoBusy && fileUri != null && !compatPlayerEnabled} />

                            {filePath != null && compatPlayerEnabled && (
                            <MediaSourcePlayer
                              rotate={effectiveRotation}
                              filePath={filePath}
                              videoStream={activeVideoStream}
                              audioStreams={activeAudioStreams}
                              audioGainByStreamId={activeAudioGainByStreamId}
                              clipVolumes={previewClipVolumes}
                              masterVideoRef={videoRef}
                              mediaSourceQuality={mediaSourceQuality}
                              ffmpegHwaccel={ffmpegHwaccel}
                              onFailedChange={setCompatPlayerFailed}
                            />
                            )}
                          </SegmentCropPreview>
                          {activeVideoStream?.width != null && activeVideoStream.height != null && editingCropSegment == null && overlayClips.some((clip) => clip.type === 'magnify') && (
                            <MagnifyLayer
                              overlayClips={overlayClips}
                              selectedOverlayId={selectedOverlayId}
                              timeStore={timeStore}
                              videoRef={videoRef}
                              crop={previewCrop}
                              videoWidth={textFrame?.width ?? activeVideoStream.width}
                              videoHeight={textFrame?.height ?? activeVideoStream.height}
                              rotation={textFrame?.rotation}
                              onSelectOverlay={setSelectedOverlayId}
                              onUpdateOverlay={updateOverlayClip}
                            />
                          )}
                          {activeVideoStream?.width != null
                        && activeVideoStream.height != null && editingCropSegment == null && (
                          <TextOverlayEditor
                            overlayClips={overlayClips}
                            selectedOverlayId={selectedOverlayId}
                            timeStore={timeStore}
                            videoWidth={textFrame?.width ?? activeVideoStream.width}
                            videoHeight={textFrame?.height ?? activeVideoStream.height}
                            rotation={textFrame?.rotation}
                            keysBlocked={exportConfirmOpen || streamsSelectorShown || settingsVisible || keyboardShortcutsVisible}
                            typeIntoOverlayId={typeIntoOverlayId}
                            onTypeIntoDone={clearTypeIntoOverlay}
                            onSelectOverlay={setSelectedOverlayId}
                            onUpdateOverlay={updateOverlayClip}
                          />
                          )}
                        </div>

                        {bigWaveformEnabled && (
                        <BigWaveform
                          waveforms={waveforms}
                          timeStore={timeStore}
                          playing={playing}
                          fileDurationNonZero={fileDurationNonZero}
                          zoom={zoomUnrounded}
                          seekRel={seekRel}
                          darkMode={darkMode}
                        />
                        )}

                        {compatPlayerEnabled && compatPlayerFailed && (
                          <PreviewFailedCard hint={compatPlayerFailedCard.hint} action={compatPlayerFailedCard.action} />
                        )}

                        {compatPlayerEnabled && (
                        <div className={styles['previewNotice']}>
                          {isRotationSet ? (
                            <>
                              <MdRotate90DegreesCcw size={22} />
                              {t('Rotation preview')}
                            </>
                          ) : (
                            // The simple editor calls it what the "Make this recording playable" choice does.
                            simpleMode ? t('Instant preview') : t('FFmpeg-assisted playback')
                          )}

                          <div
                            style={{
                              cursor: 'pointer',
                              pointerEvents: 'initial',
                              padding: '.1em .25em',
                            }}
                            role="button"
                            onClick={() => incrementMediaSourceQuality()}
                            title={t('Select playback quality')}
                          >
                            {mediaSourceQualities[mediaSourceQuality]}
                          </div>

                          {!compatPlayerRequired && (
                          <FaRegTimesCircle
                            role="button"
                            style={{
                              cursor: 'pointer',
                              pointerEvents: 'initial',
                              verticalAlign: 'middle',
                            }}
                            onClick={handleHideCompatPlayerClick}
                          />
                          )}
                        </div>
                        )}

                        {/* The simple editor's sound controls are on its audio track; a recording without one has none. */}
                        <div className={`no-user-select ${styles['previewButtons']}`}>
                          {!simpleMode && (
                          <VolumeControl
                            playbackVolume={playbackVolume}
                            setPlaybackVolume={setPlaybackVolume}
                            onToggleMutedClick={toggleMuted}
                            audioGainControls={previewAudioGainControls}
                            onAudioGainChange={updateAudioGainForStream}
                          />
                          )}

                          {!simpleMode && shouldShowPlaybackStreamSelector && (
                          <PlaybackStreamSelector
                            subtitleStreams={subtitleStreams}
                            videoStreams={videoStreams}
                            audioStreams={audioStreams}
                            activeSubtitleStreamIndex={
                            activeSubtitleStreamIndex
                          }
                            activeVideoStreamIndex={activeVideoStreamIndex}
                            activeAudioStreamIndexes={activeAudioStreamIndexes}
                            onActiveSubtitleChange={onActiveSubtitleChange}
                            onActiveVideoStreamChange={
                            onActiveVideoStreamChange
                          }
                            onActiveAudioStreamsChange={
                            onActiveAudioStreamsChange
                          }
                          />
                          )}
                        </div>
                      </div>

                      <div
                        className={`no-user-select ${styles['editorCard']}`}
                        style={bottomStyle}
                      >
                        <BottomBar
                          zoom={zoom}
                          setZoom={zoomAbs}
                          timelineToggleComfortZoom={timelineToggleComfortZoom}
                          hasVideo={hasVideo}
                          isRotationSet={isRotationSet}
                          rotation={rotation}
                          increaseRotation={increaseRotation}
                          cleanupFilesDialog={cleanupFilesDialog}
                          captureSnapshot={captureSnapshot}
                          seekAbs={seekAbs}
                          currentSegIndexSafe={currentSegIndexSafe}
                          cutSegments={cutSegments}
                          currentCutSeg={currentCutSeg}
                          setCutStart={setCutStart}
                          setCutEnd={setCutEnd}
                          setCurrentSegIndex={setCurrentSegIndex}
                          jumpCutEnd={jumpCutEnd}
                          jumpCutStart={jumpCutStart}
                          jumpTimelineStart={jumpTimelineStart}
                          jumpTimelineEnd={jumpTimelineEnd}
                          startTimeOffset={startTimeOffset}
                          setCutTime={setCutTime}
                          playing={playing}
                          shortStep={shortStep}
                          seekClosestKeyframe={seekClosestKeyframe}
                          togglePlay={togglePlay}
                          showThumbnails={filmstripShown}
                          toggleShowThumbnails={toggleShowThumbnails}
                          toggleWaveformMode={toggleWaveformMode}
                          waveformMode={waveformMode}
                          hasAudio={hasAudio}
                          keyframesEnabled={keyframesEnabled}
                          toggleShowKeyframes={toggleShowKeyframes}
                          detectedFps={detectedFps}
                          toggleLoopSelectedSegments={toggleLoopSelectedSegments}
                          isFileOpened={isFileOpened}
                          outputPlaybackRate={outputPlaybackRate}
                          setOutputPlaybackRate={setOutputPlaybackRate}
                          formatTimecode={formatTimecode}
                          parseTimecode={parseTimecode}
                          playbackRate={playbackRate}
                          onKeyframe={currentFrame?.keyframe === true}
                          playbackMode={playbackMode}
                          onAddTextOverlay={addTextOverlayNow}
                          onEditSegmentCrop={editCurrentSegmentCrop}
                          cropEditing={editingCropSegmentId != null}
                          canEditSegmentCrop={!invertCutSegments && currentCutSeg?.end != null}
                          onSplitClip={splitAtPlayhead}
                          canSplitAt={canSplitAt}
                          timeStore={timeStore}
                          fileDuration={fileDuration}
                          goToTimecode={goToTimecode}
                          formatTime={formatTime}
                          getFrameCount={getFrameCount}
                          keyBindingByAction={keyBindingByAction}
                        />

                        <Timeline
                          edgeSnapCue={edgeSnapCue}
                          onEdgeSnap={onEdgeSnap}
                          shouldShowKeyframes={shouldShowKeyframes}
                          waveforms={waveforms}
                          overviewWaveform={overviewWaveform}
                          shouldShowWaveform={shouldShowWaveform}
                          waveformEnabled={waveformEnabled}
                          waveformHeight={waveformHeight}
                          neighbouringKeyFrames={neighbouringKeyFrames}
                          filmstrip={filmstrip}
                          audioPeaks={audioPeaks}
                          audioTrackGainDb={audioTrackGainDb}
                          showAudioLane={showAudioLane}
                          onEditClipVolume={hasAudio && !invertCutSegments ? editClipVolume : undefined}
                          audioHeader={audioHeader}
                          addedSounds={sounds.added}
                          exportedClipTimes={exportedClipTimes}
                          onChangeAddedSound={changeAddedSound}
                          onEditSoundVolume={editSoundVolume}
                          markingSoundId={markingSoundId}
                          onSoundMarkEnd={endSoundMarking}
                          onAddSoundQuiet={addSoundQuietStretch}
                          onEditSoundQuiet={editSoundQuiet}
                          recordingQuiet={sounds.recordingQuiet}
                          onAddQuietStretch={addRecordingQuietStretch}
                          onEditQuiet={editRecordingQuiet}
                          getCurrentTime={getRelevantTime}
                          onScrubbingChange={onTimelineScrubbingChange}
                          timeStore={timeStore}
                          commandedTimeRef={commandedTimeRef}
                          startTimeOffset={startTimeOffset}
                          zoom={zoom}
                          seekAbs={seekAbs}
                          fileDurationNonZero={timelineDuration}
                          cutSegments={cutSegments}
                          setCurrentSegIndex={onClipClick}
                          currentSegIndexSafe={currentSegIndexSafe}
                          currentCutSeg={currentCutSeg}
                          inverseCutSegments={inverseCutSegments}
                          formatTimecode={formatTimecode}
                          formatTimeAndFrames={formatTimeAndFrames}
                          zoomWindowStartTime={zoomWindowStartTime}
                          zoomWindowEndTime={zoomWindowEndTime}
                          onZoomWindowStartTimeChange={setZoomWindowStartTime}
                          onGenerateOverviewWaveformClick={generateOverviewWaveform}
                          playing={playing}
                          isFileOpened={isFileOpened}
                          onWheel={onTimelineWheel}
                          goToTimecode={goToTimecode}
                          darkMode={darkMode}
                          setCutTime={setCutTime}
                          setCutStart={setCutStart}
                          setCutEnd={setCutEnd}
                          overlayClips={overlayClips}
                          selectedOverlayId={selectedOverlayId}
                          onSelectOverlay={setSelectedOverlayId}
                          onUpdateOverlayClip={updateOverlayClip}
                          onDeleteOverlayClip={removeOverlayClip}
                          speedControlsSegmentIds={speedControlsSegmentIds}
                          onChangeSegmentSpeed={changeSegmentSpeed}
                          onEditSegmentSpeed={editSegmentSpeed}
                          onEditSegmentCrop={editSegmentCrop}
                          onToggleSegmentSpeedControls={toggleSpeedControlsForSegment}
                          onRemoveSegmentSpeed={removeSegmentSpeed}
                          onRemoveSegment={removeSegment}
                          onArrangeSegment={simpleMode || !invertCutSegments ? arrangeClip : undefined}
                          getPlayheadSegId={getPlayheadSegId}
                          placePlayhead={placePlayhead}
                          removeSegmentKeys={keyBindingByAction['removeSelectedClips']?.keys}
                          menuKeys={timelineMenuKeys}
                          pickedClipIds={pickedClips}
                          hasVideo={hasVideo}
                        />
                      </div>
                    </Fragment>
                  )}
                </div>

                <AnimatePresence custom={clipsPanelAnimated} onExitComplete={() => setClipsPanelGone(true)}>
                  {showRightBar && isFileOpened && filePath != null && (
                    <SegmentList
                      filePath={filePath}
                      animated={clipsPanelAnimated}
                      width={rightBarWidth}
                      currentSegIndex={currentSegIndexSafe}
                      cutSegments={cutSegments}
                      inverseCutSegments={inverseCutSegments}
                      getFrameCount={getFrameCount}
                      formatTimecode={formatTimecode}
                      onSegClick={onClipClick}
                      updateSegOrder={updateSegOrder}
                      updateSegOrders={updateSegOrders}
                      onLabelSegment={labelSegment}
                      addSegment={addSegment}
                      onDuplicateSegmentClick={duplicateSegment}
                      removeSegment={removeSegment}
                      onRemoveSelected={removeSelectedSegments}
                      toggleSegmentsList={toggleSegmentsList}
                      togglePanelKeys={keyBindingByAction['toggleSegmentsList']?.keys}
                      onRemovePicked={removeSelectedClips}
                      menuKeys={clipMenuKeys}
                      selectedSegments={segmentsOrInverse.selected}
                      fileDuration={fileDuration}
                      onSelectSingleSegment={selectOnlySegment}
                      onToggleSegmentSelected={toggleSegmentSelected}
                      onDeselectAllSegments={deselectAllSegments}
                      onSelectAllSegments={selectAllSegments}
                      onInvertSelectedSegments={invertSelectedSegments}
                      onExtractSegmentsFramesAsImages={
                        extractSegmentsFramesAsImages
                      }
                      onExtractSelectedSegmentsFramesAsImages={
                        extractSelectedSegmentsFramesAsImages
                      }
                      jumpSegStart={jumpSegStart}
                      jumpSegEnd={jumpSegEnd}
                      onSelectSegmentsByLabel={selectSegmentsByLabel}
                      onSelectSegmentsByExpr={selectSegmentsByExpr}
                      onSelectAllMarkers={selectAllMarkers}
                      onMutateSegmentsByExpr={mutateSegmentsByExpr}
                      onLabelSelectedSegments={labelSelectedSegments}
                      updateSegAtIndex={updateSegAtIndex}
                      maxLabelLength={maxLabelLength}
                      editingSegmentTags={editingSegmentTags}
                      editingSegmentTagsSegmentIndex={
                        editingSegmentTagsSegmentIndex
                      }
                      setEditingSegmentTags={setEditingSegmentTags}
                      setEditingSegmentTagsSegmentIndex={
                        setEditingSegmentTagsSegmentIndex
                      }
                      onEditSegmentTags={onEditSegmentTags}
                      getSegEstimatedSize={getSegEstimatedSize}
                      onEditSpeed={editSegmentSpeed}
                      onEditCrop={editSegmentCrop}
                      onEditVolume={simpleMode ? editClipVolume : undefined}
                      renamingSegId={renamingSegId}
                      setRenamingSegId={setRenamingSegId}
                      pickedClipIds={pickedClips}
                      onPickClipsInBox={onPickClipsInBox}
                      onStartOver={startOver}
                    />
                  )}
                </AnimatePresence>
              </div>

              {/* Dialogs */}

              {/* Outside the preview: portal events still bubble through React parents, e.g. a wheel to the crop editor. */}
              {clipVolumeEditor != null && clipVolumeEditorSegment != null && (
                <ClipVolumePopover
                  anchor={clipVolumeEditor.anchor}
                  clipLabel={clipVolumeEditorSegment.name || t('Clip {{number}}', { number: clipVolumeEditorIndex + 1 })}
                  audioGainDb={clipVolumeEditorSegment.audioGainDb}
                  audioMuted={clipVolumeEditorSegment.audioMuted === true}
                  trackGainDb={sharedTrackGainDb}
                  onChange={onClipVolumeChange}
                  onClose={closeClipVolumeEditor}
                  fallbackFocus={clipVolumeFallbackFocus}
                />
              )}

              {soundVolumeEditor != null && (soundVolumeEditorStretch != null || (soundVolumeEditor.stretchAt == null && soundVolumeEditorSound != null)) && (
                <ClipVolumePopover
                  anchor={soundVolumeEditor.anchor}
                  title={soundVolumeEditorStretch != null ? t('Stretch volume') : t('Sound volume')}
                  clipLabel={soundVolumeEditorStretch != null ? '' : basename(soundVolumeEditorSound!.path)}
                  audioGainDb={soundVolumeEditorStretch != null ? soundVolumeEditorStretch.gainDb : soundVolumeEditorSound!.gainDb}
                  audioMuted={soundVolumeEditorStretch != null ? soundVolumeEditorStretch.muted === true || soundVolumeEditorStretch.gainDb == null : soundVolumeEditorSound!.muted === true}
                  trackGainDb={undefined}
                  onChange={onSoundVolumeChange}
                  onClose={closeSoundVolumeEditor}
                  onMutePart={soundVolumeEditorStretch == null ? () => {
                    setMarkingSoundId(soundVolumeEditor.soundId);
                    closeSoundVolumeEditor();
                  } : undefined}
                />
              )}

              <ExportConfirm
                areWeCutting={areWeCutting}
                segmentsOrInverse={segmentsOrInverse}
                segmentsToExport={segmentsToExport}
                willMerge={willMerge}
                visible={exportConfirmOpen}
                onClosePress={closeExportConfirm}
                onExportConfirm={editedBatch != null ? runEditedBatch : onExportConfirm}
                batchCount={editedBatch?.length}
                renderOutFmt={renderOutFmt}
                soundOnlyFileType={soundOnlyFileType}
                outputDir={outputDir}
                numStreamsTotal={numStreamsTotal}
                numStreamsToCopy={numStreamsToCopy}
                onShowStreamsSelectorClick={handleShowStreamsSelectorClick}
                tracks={exportTracks}
                soundNote={soundsLeftOutNote ?? (invertCutSegments && sounds.added.length > 0 ? t('The sounds you added are left out, because your clips are cut away.') : undefined)}
                lockedTrack={lockedPicture != null && filePath != null ? { key: `${filePath}:${lockedPicture.index}`, hint: lockedPicture.hint } : undefined}
                outFormat={fileFormat}
                cutFileTemplate={cutFileTemplate}
                cutMergedFileTemplate={cutMergedFileTemplate}
                generateCutFileNames={
                  isSizeLimitedExport
                    ? soundOnlyNames.custom
                    : soundOnlyNames.cut
                }
                generateCutMergedFileNames={
                  isSizeLimitedExport
                    ? soundOnlyNames.customMerged
                    : soundOnlyNames.merged
                }
                generateAutoCutFileNames={
                  isSizeLimitedExport
                    ? soundOnlyNames.auto
                    : undefined
                }
                generateAutoCutMergedFileNames={
                  isSizeLimitedExport
                    ? soundOnlyNames.autoMerged
                    : undefined
                }
                currentSegIndexSafe={currentSegIndexSafe}
                mainCopiedThumbnailStreams={mainCopiedThumbnailStreams}
                needSmartCut={needSmartCut}
                isEncoding={isEncodingUi}
                encBitrate={encBitrate}
                setEncBitrate={setEncBitrate}
                toggleSettings={toggleSettings}
                outputPlaybackRate={outputPlaybackRate}
                lossyMode={lossyMode}
                neighbouringKeyFrames={simpleMode ? clipStartKeyframes : neighbouringKeyFrames}
                findNearestKeyFrameTime={simpleMode ? findClipStartKeyframe : findNearestKeyFrameTime}
                sizeLimitedSourceVideoStream={sizeLimitedStreams.videoStream != null ? getShapedVideoStream(sizeLimitedStreams.videoStream, cropRatio, effectiveRotation) : undefined}
                sizeLimitedSourceFps={sizeLimitedSourceFps}
                sizeLimitedSourceRotation={effectiveRotation}
                sizeLimitedHasAudio={sizeLimitedStreams.audioStream != null}
                hasOverlayClips={hasOverlayClips}
              />

              <Dialog.OpenedRoot
                open={streamsSelectorShown}
                onOpenChange={setStreamsSelectorShown}
              >
                <Dialog.Portal>
                  <Dialog.Overlay />
                  <Dialog.Content style={{ width: simpleMode ? '28rem' : '48rem' }}>
                    <Dialog.Title>{t('Tracks')}</Dialog.Title>
                    <Dialog.Description>{t('What the export keeps.')}</Dialog.Description>

                    {mainStreams && filePath != null && (
                      <StreamsSelector
                        mainFilePath={filePath}
                        mainFileFormat={mainFileFormat}
                        mainFileChapters={mainFileChapters}
                        allFilesMeta={allFilesMeta}
                        externalFilesMeta={externalFilesMeta}
                        setExternalFilesMeta={setExternalFilesMeta}
                        showAddStreamSourceDialog={
                          showIncludeExternalStreamsDialog
                        }
                        mainFileStreams={mainStreams}
                        isCopyingStreamId={isCopyingStreamId}
                        toggleCopyStreamId={toggleCopyStreamId}
                        setCopyStreamIdsForPath={setCopyStreamIdsForPath}
                        onExtractAllStreamsPress={extractAllStreams}
                        onExtractStreamPress={extractSingleStream}
                        shortestFlag={shortestFlag}
                        setShortestFlag={setShortestFlag}
                        nonCopiedExtraStreams={nonCopiedExtraStreams}
                        customTagsByFile={customTagsByFile}
                        setCustomTagsByFile={setCustomTagsByFile}
                        paramsByStreamId={paramsByStreamId}
                        updateStreamParams={updateStreamParams}
                        formatTimecode={formatTimecode}
                        loadSubtitleTrackToSegments={
                          loadSubtitleTrackToSegments
                        }
                        toggleCopyStreamIds={toggleCopyStreamIds}
                        changeEnabledStreamsFilter={changeEnabledStreamsFilter}
                        toggleCopyAllStreamsForPath={
                          toggleCopyAllStreamsForPath
                        }
                        onStreamSourceFileDrop={handleStreamSourceFileDrop}
                        simpleMode={simpleMode}
                        lockedPicture={lockedPicture}
                      />
                    )}

                    <Dialog.CloseButton />
                  </Dialog.Content>
                </Dialog.Portal>
              </Dialog.OpenedRoot>

              <LastCommands
                visible={lastCommandsVisible}
                onTogglePress={toggleLastCommands}
                ffmpegCommandLog={ffmpegCommandLog}
                setFfmpegCommandLog={setFfmpegCommandLog}
              />

              <Dialog.OpenedRoot open={settingsVisible} onOpenChange={toggleSettings}>
                <Dialog.Portal>
                  <Dialog.Overlay />
                  <Dialog.Content
                    aria-describedby={undefined}
                    // Focus the dialog itself, not the first tab, so opening Settings doesn't draw a focus ring on "General".
                    onOpenAutoFocus={(e) => {
                      e.preventDefault();
                      (e.currentTarget as HTMLElement | null)?.focus({ preventScroll: true });
                    }}
                    style={{
                      width: 'min(52rem, 92vw)',
                      height: 'min(38rem, 86vh)',
                      padding: 0,
                      overflow: 'hidden',
                      display: 'flex',
                      flexDirection: 'column',
                    }}
                  >
                    <div className={styles['settingsDialogHeader']}>
                      <Dialog.Title style={{ margin: 0 }}>{t('Settings')}</Dialog.Title>
                    </div>

                    <div className={styles['settingsDialogBody']}>
                      <Settings
                        category={settingsCategory}
                        setCategory={setSettingsCategory}
                        onKeyboardShortcutsDialogRequested={() => {
                          // From Settings: every action, the advanced ones too.
                          setKeyboardShortcutsView('all');
                          toggleKeyboardShortcuts();
                        }}
                        askForCleanupChoices={changeCleanupChoices}
                        onProjectFileLocationChange={changeProjectFileLocation}
                      />
                    </div>
                    <Dialog.CloseButton />
                  </Dialog.Content>
                </Dialog.Portal>
              </Dialog.OpenedRoot>

              <ConcatDialog
                isShown={batchFiles.length > 0 && concatDialogOpen}
                onHide={closeConcatDialog}
                paths={batchFilePaths}
                mergedFileTemplate={mergedFileTemplateOrDefault}
                generateMergedFileNames={generateMergedFileNames}
                onConcat={userConcatFiles}
                setAlwaysConcatMultipleFiles={setAlwaysConcatMultipleFiles}
                alwaysConcatMultipleFiles={alwaysConcatMultipleFiles}
                fileFormat={fileFormat}
                setFileFormat={setFileFormat}
                detectedFileFormat={detectedFileFormat}
                setDetectedFileFormat={setDetectedFileFormat}
                onOutputFormatUserChange={onOutputFormatUserChange}
              />

              {/* Loaded the first time it's opened, not at every start; then kept, so it fades out when it closes. */}
              {keyboardShortcutsMounted && (
                <Suspense fallback={null}>
                  <KeyboardShortcuts
                    isShown={keyboardShortcutsVisible}
                    onHide={closeKeyboardShortcuts}
                    keyBindings={keyBindings}
                    setKeyBindings={setKeyBindings}
                    resetShortcuts={resetShortcuts}
                    getKeyboardAction={getKeyboardAction}
                    initialView={keyboardShortcutsView}
                    onChangeShortcutsRequested={openShortcutSettings}
                  />
                </Suspense>
              )}

              {isFileOpened && fileDragActive && !working && (
                <div className={styles['dropOverlay']} aria-hidden>
                  <div className={styles['dropOverlayCard']}>
                    <FiDownload />
                    {t('Drop to open')}
                  </div>
                </div>
              )}

              {/* This should probably be last, so that it's always on top */}
              <AnimatePresence>
                {/* A quiet task (opening a clip) that stops to ask something ("Can't find the recording", what to do with a
                    dropped file) is waiting for you, not working: its card goes while the question is up. */}
                {working && !(working.quiet && (genericDialog != null || fileQuestionShown)) && (
                  <Working
                    text={working.text}
                    detailText={working.detailText}
                    phase={simpleMode ? working.phase : undefined}
                    quiet={working.quiet}
                    progress={progress}
                    strip={exportStrip}
                    onAbortClick={abortWorking}
                  />
                )}
              </AnimatePresence>

              <GenericDialog
                dialog={genericDialog}
                onOpenChange={onGenericDialogOpenChange}
              />

              {/* Kept with its clip while it fades out. */}
              {speedDialogSegment != null && (
                <SegmentSpeedDialog
                  key={speedDialogSegment.segId}
                  open={editingSpeedSegment != null}
                  segment={speedDialogSegment}
                  fileDuration={fileDuration}
                  formatTimecode={formatTimecode}
                  onApply={(speed) => {
                    applySegmentSpeed(speedDialogSegment.segId, speed);
                    setEditingSpeedSegmentId(undefined);
                  }}
                  onClose={() => setEditingSpeedSegmentId(undefined)}
                />
              )}

              <WhatsNew />
              <UpdateNotice visible={!settingsVisible} overClipsPanel={showRightBar && isFileOpened && filePath != null} />

              <ErrorDialog
                error={genericError}
                onOpenChange={onErrorDialogOpenChange}
              />
            </div>

            <SwalContainer darkMode={darkMode} style={baseColorStyle} />
            <TooltipLayer />
            <MenuHost />
          </UserSettingsContext.Provider>
        </SegColorsContext.Provider>
      </AppContext.Provider>
    </MotionConfig>
  );
}

export default memo(App);
