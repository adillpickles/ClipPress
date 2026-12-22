import { z } from 'zod';
import type { MenuEntry } from './components/Menu';
import type { FFprobeChapter, FFprobeFormat, FFprobeStream } from '../../common/ffprobe';
import type { FileStream } from './ffmpeg';
import { cropShapes, minCropSize } from './segmentCrop';
import type { SegmentCrop } from './segmentCrop';
import type { UndoableSetOptions } from './undoableHistory';


export interface ChromiumHTMLVideoElement extends HTMLVideoElement {
  videoTracks?: { id: string, selected: boolean }[]
}
export interface ChromiumHTMLAudioElement extends HTMLAudioElement {
  audioTracks?: { id: string, enabled: boolean }[]
}

export const openFilesActionArgsSchema = z.tuple([z.string().array()]);
export type OpenFilesActionArgs = z.infer<typeof openFilesActionArgsSchema>

export const goToTimecodeDirectArgsSchema = z.tuple([z.object({ time: z.string() })]);
export type GoToTimecodeDirectArgs = z.infer<typeof goToTimecodeDirectArgsSchema>

export const awaitEventArgsSchema = z.tuple([z.object({ eventName: z.string() })]);
export type AwaitEventArgs = z.infer<typeof awaitEventArgsSchema>;

export const segmentTagsSchema = z.record(z.string(), z.string());

export type SegmentTags = z.infer<typeof segmentTagsSchema>

export type EditingSegmentTags = Record<string, SegmentTags>

export const segmentCropSchema = z.object({
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  width: z.number().min(minCropSize).max(1),
  height: z.number().min(minCropSize).max(1),
  // Equal sides are the recording's own shape; other ratios are the export's shape (Beta 7, segmentCrop.ts).
}).refine((crop) => crop.x + crop.width <= 1.000001 && crop.y + crop.height <= 1.000001, 'Crop must fit within the source');

export const llcProjectSaveableSegmentSchema = z.object({
  start: z.number(),
  end: z.number().optional(),
  name: z.string(),
  tags: segmentTagsSchema.optional(),
  selected: z.boolean().optional(),
  // Any positive speed: one outside this version's range plays at 100% (getSegmentSpeed), rather than a project saved
  // by a newer version failing to open at all.
  speed: z.number().positive().optional(),
  crop: segmentCropSchema.optional(),
  /** The clip's own volume in dB, added to each track's. No limits here: one odd value must not reject the whole project. */
  audioGainDb: z.number().optional(),
  /** Silences the clip but keeps its volume for when it is un-muted. */
  audioMuted: z.boolean().optional(),
  /** Marks a project's only segment as the untouched whole file. Older readers drop it and load an ordinary segment. */
  initial: z.boolean().optional(),
});

export const streamParamsSchema = z.object({
  customTags: z.record(z.string(), z.string()).optional(),
  disposition: z.string().optional(),
  bsfH264Mp4toannexb: z.boolean().optional(),
  bsfHevcMp4toannexb: z.boolean().optional(),
  bsfHevcAudInsert: z.boolean().optional(),
  tag: z.string().optional(),
  audioGainDb: z.number().optional(),
});

export type StreamParams = z.infer<typeof streamParamsSchema>;

export const llcProjectStreamEditSchema = z.object({
  streamId: z.number(),
  params: streamParamsSchema,
});

export type ProjectStreamEdit = z.infer<typeof llcProjectStreamEditSchema>;

export const overlayBoxSchema = z.object({
  x: z.number(),
  y: z.number(),
  width: z.number(),
  height: z.number(),
});

export type OverlayBox = z.infer<typeof overlayBoxSchema>;

export const textOverlayClipSchema = z.object({
  overlayId: z.string(),
  type: z.literal('text'),
  start: z.number(),
  end: z.number(),
  text: z.string(),
  /** Fraction of the video height. Older projects omit it and derive it from the box height. */
  fontSize: z.number().optional(),
  box: overlayBoxSchema,
  // Its look (Beta 7): unset is the original white Arial with a soft shadow. Older readers ignore these.
  /** A font installed on the PC; Arial where it isn't. */
  fontFamily: z.string().optional(),
  bold: z.boolean().optional(),
  italic: z.boolean().optional(),
  underline: z.boolean().optional(),
  /** "#rrggbb" */
  color: z.string().regex(/^#[\da-f]{6}$/i).optional(),
  /** The outline's colour ("#rrggbb"); none when unset. */
  outline: z.string().regex(/^#[\da-f]{6}$/i).optional(),
});

export type TextOverlayClip = z.infer<typeof textOverlayClipSchema>;

/**
 * Magnify (Beta 7): a part of the picture (`source`) shown enlarged at `box`, for a stretch of time. Both are fractions
 * of the exported picture, like a text's box.
 */
export const magnifyOverlayClipSchema = z.object({
  overlayId: z.string(),
  type: z.literal('magnify'),
  start: z.number(),
  end: z.number(),
  source: overlayBoxSchema,
  box: overlayBoxSchema,
});

export type MagnifyOverlayClip = z.infer<typeof magnifyOverlayClipSchema>;
export type OverlayClip = TextOverlayClip | MagnifyOverlayClip;

export const overlayClipSchema = z.discriminatedUnion('type', [textOverlayClipSchema, magnifyOverlayClipSchema]);

/** A stretch of a sound played quieter, or not at all (Beta 7), in the sound's own seconds. */
export const quietStretchSchema = z.object({
  start: z.number(),
  end: z.number(),
  /** Unset with `muted`: silent. */
  gainDb: z.number().optional(),
  muted: z.boolean().optional(),
});

export type QuietStretch = z.infer<typeof quietStretchSchema>;

/**
 * A sound added under the video (Beta 7, its own lane): it plays straight through the finished video from `at`, not
 * cut with the clips.
 */
export const addedSoundSchema = z.object({
  soundId: z.string(),
  path: z.string(),
  /** The file's sound that's used, when it also has one FFmpeg can't decode (an iPhone video); else its first. */
  streamIndex: z.number().optional(),
  /** Where it starts, in seconds of the finished video. */
  at: z.number(),
  /** The part of the file played, in the file's seconds. */
  start: z.number(),
  end: z.number(),
  /** The file's length. */
  duration: z.number(),
  gainDb: z.number().optional(),
  muted: z.boolean().optional(),
  quiet: quietStretchSchema.array().optional(),
});

export type AddedSound = z.infer<typeof addedSoundSchema>;

// todo remove some time in the future
export const llcProjectV1Schema = z.object({
  version: z.literal(1),
  mediaFileName: z.string().optional(),
  cutSegments: z.object({
    start: z.number().optional(),
    end: z.number().optional(),
    name: z.string(),
    tags: segmentTagsSchema.optional(),
  }).array(),
});

export const llcProjectV2Schema = z.object({
  version: z.literal(2),
  mediaFileName: z.string().optional(),
  cutSegments: llcProjectSaveableSegmentSchema.array(),
});

export const llcProjectV3Schema = z.object({
  version: z.literal(3),
  mediaFileName: z.string().optional(),
  /** Where the recording is: a project kept in ClipPress's own folder isn't next to it. Older readers ignore it. */
  mediaFilePath: z.string().optional(),
  /** The recording's length in seconds when saved, to check a recording found elsewhere against. Older readers ignore it. */
  mediaDuration: z.number().optional(),
  cutSegments: llcProjectSaveableSegmentSchema.array(),
  streamEdits: z.object({
    customTags: z.record(z.string(), z.string()).optional(),
    streamParams: llcProjectStreamEditSchema.array().optional(),
  }).optional(),
  overlayClips: overlayClipSchema.array().optional(),
  /** The export's shape (Beta 7), when it isn't the recording's own. Older readers ignore it. */
  cropShape: z.enum(cropShapes).optional(),
  /** Sounds added under the video (Beta 7). Older readers ignore them. */
  addedSounds: addedSoundSchema.array().optional(),
  /** Quiet or muted stretches of the recording's own sound (Beta 7), in the recording's seconds. */
  recordingQuiet: quietStretchSchema.array().optional(),
});

export type LlcProject = z.infer<typeof llcProjectV3Schema>

export interface SegmentBase {
  start: number,
  end?: number | undefined,
  name?: string | undefined,
  speed?: number | undefined,
  crop?: SegmentCrop | undefined,
  audioGainDb?: number | undefined,
  audioMuted?: boolean | undefined,
}

export interface DefiniteSegmentBase {
  start: number,
  end: number,
  speed?: number | undefined,
  crop?: SegmentCrop | undefined,
  audioGainDb?: number | undefined,
  audioMuted?: boolean | undefined,
}

export interface SegmentColorIndex {
  segColorIndex: number,
}

export interface StateSegment extends SegmentBase, SegmentColorIndex {
  name: string;
  segId: string;
  tags?: SegmentTags | undefined;
  initial?: true,
  selected: boolean,
}

export interface SegmentToExport extends DefiniteSegmentBase {
  originalIndex: number,
  name?: string | undefined;
  tags?: SegmentTags | undefined;
}

export interface InverseCutSegment extends DefiniteSegmentBase {
  segId: string;
}


export type PlaybackMode = 'loop-segment-start-end' | 'loop-segment' | 'play-segment-once' | 'play-selected-segments' | 'loop-selected-segments';

export type EdlFileType = 'llc' | 'csv' | 'csv-frames' | 'cutlist' | 'xmeml' | 'fcpxml' | 'dv-analyzer-summary-txt' | 'cue' | 'pbf' | 'edl' | 'srt' | 'otio';

export type EdlImportType = 'youtube' | EdlFileType;

export type EdlExportType = 'csv' | 'tsv-human' | 'csv-human' | 'csv-frames' | 'srt' | 'llc';

export interface WaveformBase {
  createdAt: Date,
}

export interface WaveformSlice extends WaveformBase {
  from: number,
  to: number,
  duration: number,
  url?: string, // undefined while rendering
  failed?: true, // if failed to render
}

export interface OverviewWaveform extends WaveformBase {
  url: string,
}

export type RenderableWaveform = WaveformSlice | OverviewWaveform;

export type FfmpegCommandLog = { command: string, time: Date }[];

export type {
  SizeLimitedEncoderCapabilities,
  SizeLimitedEncoderName,
  SizeLimitedEncoderPreset,
  SizeLimitedExecutionMode,
  SizeLimitedExecutionResult,
  SizeLimitedExportOptions,
  SizeLimitedHardwareTarget,
  SizeLimitedPlan,
  SizeLimitedPlannerProfileId,
  SizeLimitedProgressMetadata,
  SizeLimitedResolvedStrategy,
  SizeLimitedRetryStep,
  SizeLimitedStrategyId,
  SizeLimitedTuningProfile,
} from './sizeLimitedTypes';

export interface Thumbnail {
  time: number
  url: string
}

export type FormatTimecode = (a: { seconds: number, shorten?: boolean | undefined, fileNameFriendly?: boolean | undefined }) => string;
export type ParseTimecode = (val: string) => number | undefined;

export type GetFrameCount = (sec: number) => number | undefined;

export type UpdateSegAtIndex = (index: number, newProps: Partial<StateSegment>, options?: UndoableSetOptions) => void;

/** A menu for the app's own menu (Menu.tsx): Electron's template shape. */
export type ContextMenuTemplate = MenuEntry[];

export type ExportMode = 'segments_to_chapters' | 'merge' | 'merge+separate' | 'separate';

export type FilesMeta = Record<string, {
  streams: FileStream[];
  format: FFprobeFormat;
  chapters: FFprobeChapter[];
}>

export type CopyfileStreams = {
  path: string;
  streamIds: number[];
}[]

export interface Chapter { start: number, end: number, name?: string | undefined }

export type LiteFFprobeStream = Pick<FFprobeStream, 'index' | 'codec_type' | 'codec_tag' | 'codec_name' | 'disposition' | 'tags' | 'sample_rate' | 'time_base' | 'has_b_frames' | 'undecodable'>;

export interface FileStats {
  size: number | bigint,
  atime: number,
  mtime: number,
  ctime: number,
  birthtime: number,
}

export type AllFilesMeta = Record<string, {
  streams: LiteFFprobeStream[];
  format: FFprobeFormat;
  chapters: FFprobeChapter[];
}>

export type CustomTagsByFile = Record<string, Record<string, string>>;

export type ParamsByStreamId = Map<string, Map<number, StreamParams>>;

export interface BatchFile {
  path: string,
  name: string,
}

export type KeyboardLayoutMap = Map<string, string>;
