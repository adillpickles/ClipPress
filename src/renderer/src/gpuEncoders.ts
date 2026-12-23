import type { SizeLimitAdvancedNvencPreset } from '../../common/types.js';
import type { FFprobeStream } from '../../common/ffprobe';
import type { EncoderSizeRules } from './sizeLimitedResolution';
import type { SizeLimitedCodec, SizeLimitedEncoderCapabilities, SizeLimitedEncoderName, SizeLimitedGpuCapability, SizeLimitedHardwareTarget } from './sizeLimitedTypes';

/**
 * Hardware encoders across GPU vendors.
 *
 * The bundled FFmpeg ships NVIDIA (NVENC), AMD (AMF) and Intel (Quick Sync) encoders, and each
 * only needs the graphics driver the user already has, so ClipPress can use any of them without
 * extra downloads. Availability is probed by actually opening the encoder, because a build that
 * lists `av1_nvenc` still fails on an RTX 30-series card (no AV1 encoder) or on AMD hardware.
 *
 * Kept free of `window` and the ffmpeg runner so the benchmark can load it in plain Node.
 */

export type GpuEncoderName = Exclude<SizeLimitedEncoderName, 'libx264' | 'libx265' | 'libsvtav1'>;
export type GpuVendor = Exclude<SizeLimitedHardwareTarget, 'cpu'>;
type GpuCapabilityKey = SizeLimitedGpuCapability;

interface GpuEncoderInfo {
  encoder: GpuEncoderName,
  codec: SizeLimitedCodec,
  vendor: GpuVendor,
  capability: GpuCapabilityKey,
}

// Preference order: NVENC has the most tuned arguments, then AMD, then Intel. On a laptop with
// an Intel iGPU and a discrete NVIDIA or AMD card this picks the discrete card.
export const gpuEncoders: readonly GpuEncoderInfo[] = [
  { encoder: 'av1_nvenc', codec: 'av1', vendor: 'nvidia', capability: 'av1Nvenc' },
  { encoder: 'av1_amf', codec: 'av1', vendor: 'amd', capability: 'av1Amf' },
  { encoder: 'av1_qsv', codec: 'av1', vendor: 'intel', capability: 'av1Qsv' },
  { encoder: 'h264_nvenc', codec: 'h264', vendor: 'nvidia', capability: 'h264Nvenc' },
  { encoder: 'h264_amf', codec: 'h264', vendor: 'amd', capability: 'h264Amf' },
  { encoder: 'h264_qsv', codec: 'h264', vendor: 'intel', capability: 'h264Qsv' },
  // For cards that can't encode AV1 (RTX 20/30, RX 5000/6000, older Intel): about as quick as H.264 and much sharper
  // at the same size. Discord plays HEVC on desktop and the web since 2024.
  { encoder: 'hevc_nvenc', codec: 'hevc', vendor: 'nvidia', capability: 'hevcNvenc' },
  { encoder: 'hevc_amf', codec: 'hevc', vendor: 'amd', capability: 'hevcAmf' },
  { encoder: 'hevc_qsv', codec: 'hevc', vendor: 'intel', capability: 'hevcQsv' },
];

export function getGpuEncoderInfo(encoder: SizeLimitedEncoderName) {
  return gpuEncoders.find((info) => info.encoder === encoder);
}

export function isGpuEncoderAvailable(capabilities: SizeLimitedEncoderCapabilities, encoder: GpuEncoderName) {
  const info = getGpuEncoderInfo(encoder);
  return info != null && capabilities[info.capability] === true;
}

/** The preferred working GPU encoder for a codec, if any. */
export function pickGpuEncoder(capabilities: SizeLimitedEncoderCapabilities, codec: SizeLimitedCodec) {
  return gpuEncoders.find((info) => info.codec === codec && capabilities[info.capability] === true);
}

/** "Use the GPU" switched off: the encoders found, minus every one on the graphics card. */
export function withoutGpuEncoders(capabilities: SizeLimitedEncoderCapabilities): SizeLimitedEncoderCapabilities {
  const cpuOnly = { ...capabilities };
  for (const { capability } of gpuEncoders) cpuOnly[capability] = false;
  return cpuOnly;
}

/**
 * Quality on a graphics card without the codec's own encoder: from this many CPU threads the CPU's sharper encode is
 * worth its time, below it the card's H.264 is far quicker. SVT-AV1 at preset 7 takes 2-2.75× a 1080p60 clip's length on
 * 4 threads of a recent CPU (measured: 40-55 s for 20 s; a 2015-era one, the kind beside a card without the codec, is
 * slower): kept from 4 threads.
 */
export const minCpuThreadsForCpuAv1 = 4;

/**
 * The same for CPU HEVC (x265 Quality): 61 s for 20 s of 1080p60 on 4 threads and 112 s on 2 (measured), 1.1-1.5×
 * SVT-AV1's time, so it needs 5-6 threads to match AV1's time on 4: kept from 6, as older CPUs are slower per thread.
 */
export const minCpuThreadsForCpuHevc = 6;

/** NVENC preset names are the shared vocabulary; AMD and Intel map them to their own scales. */
export function getAmfQualityPreset(encoder: 'av1_amf' | 'h264_amf' | 'hevc_amf', preset: SizeLimitAdvancedNvencPreset) {
  const level = Number(preset.slice(1));
  if (level <= 2) return 'speed';
  if (level <= 5) return 'balanced';
  // AV1's mode above "quality" at p7. FFmpeg 9.0's HEVC and H.264 encoders have one too, not yet measured on an AMD card.
  return encoder === 'av1_amf' && level === 7 ? 'high_quality' : 'quality';
}

const qsvPresets = ['veryfast', 'faster', 'fast', 'medium', 'slow', 'slower', 'veryslow'] as const;

export function getQsvPreset(preset: SizeLimitAdvancedNvencPreset) {
  return qsvPresets[Math.min(qsvPresets.length, Math.max(1, Number(preset.slice(1)))) - 1]!;
}

/** The longest side every GPU's H.264 encoder takes. */
export const maxGpuH264Side = 4096;

/**
 * The picture sizes an encoder takes as they are. AMD's AV1 encoder needs 64×16 blocks on RX 7000 cards and current
 * Ryzen chips (8×2 on RX 9000; 64×16 suits both), or it pads the picture and players show black bars; every GPU's
 * H.264 encoder stops at 4096 on a side, and so does HEVC on the oldest cards that have it (GTX 900, RX 400, 6th-gen
 * Intel).
 */
export function getEncoderSizeRules(encoder: SizeLimitedEncoderName): EncoderSizeRules | undefined {
  if (encoder === 'av1_amf') return { alignWidth: 64, alignHeight: 16 };
  if (encoder === 'h264_nvenc' || encoder === 'h264_amf' || encoder === 'h264_qsv') return { alignWidth: 2, alignHeight: 2, maxSide: maxGpuH264Side };
  if (encoder === 'hevc_nvenc' || encoder === 'hevc_amf' || encoder === 'hevc_qsv') return { alignWidth: 2, alignHeight: 2, maxSide: maxGpuH264Side };
  return undefined;
}

export const gpuVendorLabels: Record<GpuVendor, string> = {
  nvidia: 'NVIDIA',
  amd: 'AMD',
  intel: 'Intel',
};

export const gpuEncoderLabels: Record<SizeLimitedEncoderName, string> = {
  libsvtav1: 'CPU AV1 (SVT-AV1)',
  libx264: 'CPU H.264',
  libx265: 'CPU HEVC (x265)',
  av1_nvenc: 'NVIDIA AV1',
  h264_nvenc: 'NVIDIA H.264',
  av1_amf: 'AMD AV1',
  h264_amf: 'AMD H.264',
  av1_qsv: 'Intel AV1',
  h264_qsv: 'Intel H.264',
  hevc_nvenc: 'NVIDIA HEVC',
  hevc_amf: 'AMD HEVC',
  hevc_qsv: 'Intel HEVC',
};

/**
 * Hardware decoding for exports.
 *
 * D3D11VA works on NVIDIA, AMD and Intel GPUs alike and hands frames back to system memory, so
 * every CPU filter (crop, speed, text, scaling) keeps working unchanged. Codecs or profiles the
 * GPU cannot decode fall back to software inside FFmpeg.
 *
 * Measured with 1440p60 HEVC and NVENC: a single-input export went from 12.4 s to 7.2 s on 4 CPU
 * threads and 6.8 s to 6.0 s on 8, and was unchanged on 16.
 *
 * Merges decode on the GPU too, whatever the CPU (measured in Beta 6.1 on AV1 NVENC recordings, a 16-thread Ryzen
 * and an RTX 5060 Ti). Two 1440p30 AV1 clips at 400% took 8.6 s instead of 21 s, the same pair at 100% 2.9 s instead
 * of 5.2 s, two 1080p60 HEVC clips 14 s instead of 36-44 s at 400% and 6.0 s instead of 12.2 s at 100%, and three of
 * them 6.5 s instead of 11.4 s, every output byte-for-byte the same size. (Beta 6 kept merges on the CPU above 8
 * threads, from an older 1440p60 HEVC measurement.)
 *
 * Every input of a merged export gets its own decoder, all open at once, and each holds a pool
 * of GPU frames (about 250 MB for 1440p). Above this many source pixels across inputs we decode
 * on the CPU rather than risk running a smaller card out of memory.
 */
export const maxHardwareDecodePixels = 17_000_000;

/** 1440p: larger recordings' frames don't stay on the GPU to the end (canKeepFramesToTheEnd). */
const maxFramesToTheEndPixels = 2560 * 1440;

export function shouldUseHardwareDecode({ platform, enabled, inputCount, width, height }: {
  platform: string,
  enabled: boolean,
  inputCount: number,
  width: number | undefined,
  height: number | undefined,
}) {
  if (!enabled || platform !== 'win32' || inputCount < 1) return false;
  const pixels = (width ?? 0) * (height ?? 0);
  if (!(pixels > 0)) return false;
  return pixels * inputCount <= maxHardwareDecodePixels;
}

/** Input options; place before each video `-i`. `to_the_end`: see {@link canKeepFramesToTheEnd}. */
export function getHardwareDecodeArgs(useHardwareDecode: boolean, keepFramesOnGpu: boolean | 'to_the_end' = false) {
  if (!useHardwareDecode) return [];
  if (keepFramesOnGpu === 'to_the_end') return ['-hwaccel', 'cuda', '-hwaccel_output_format', 'cuda'];
  return keepFramesOnGpu ? ['-hwaccel', 'd3d11va', '-hwaccel_output_format', 'd3d11'] : ['-hwaccel', 'd3d11va'];
}

/**
 * A sped-up clip decoded on the GPU can keep its frames there until `fps` has dropped the ones the export doesn't
 * keep (at 400%, three in four): `setpts` and `fps` only read timestamps, so only the kept frames are copied to the
 * CPU for the rest of the filters. That copy was most of a sped-up export's time (measured):
 * two 1440p30 AV1 clips at 400% with a text, exported with AV1 NVENC, took 3.9 s instead of 6.6 s, two
 * 1080p60 HEVC clips 5.4 s instead of 9.4 s, 10-bit HEVC 2.7 s instead of 6.5 s, with as many frames and a size
 * within 1%. It also drops them evenly from the first frame (the encoder's own dropping kept the first three).
 *
 * The format to copy the frames into, or undefined for a source D3D11 doesn't decode to one of these.
 */
export function getGpuFramesDownloadFormat(pixFmt: string | undefined) {
  if (pixFmt === 'yuv420p' || pixFmt === 'yuvj420p') return 'nv12';
  if (pixFmt === 'yuv420p10le') return 'p010';
  return undefined;
}

/**
 * Joined clips can drop their frames on the GPU only up to this many. Each clip's frames then sit on the export's own
 * frame grid, and concat takes each clip's length from them, so every join can land up to half a frame from where
 * it's planned (measured: +12.5 ms per join at 30 fps). With up to two joins that stays within one frame; longer
 * merges take the old path, whose joins are exact.
 */
export const maxGpuFramesClips = 3;

/**
 * Whether a clip is long enough in the export for `fps` to drop its unkept frames early: `fps` rounds a clip shorter
 * than half a frame to no frame at all, where the encoder's constant frame rate keeps one. So it needs two frames at the
 * rate it keeps; otherwise (or with that rate unknown) every frame goes on to the encoder, as before.
 */
export const canDropFramesEarly = ({ duration, fps }: { duration: number, fps: number | undefined }) => fps != null && fps > 0 && duration * fps >= 2;

const plainDisplayMatrix = [65536, 0, 0, 0, 65536, 0, 0, 0, 1_073_741_824];

/**
 * Whether the recording's picture is shown just as its frames are stored: not turned, flipped or cropped by what the
 * file says about them. FFmpeg does those with CPU filters of its own, and leaves them out without a word for frames that
 * stay on the GPU. The matrix itself, as a picture that is only flipped has a rotation of 0.
 */
export const isPictureShownAsStored = ({ side_data_list: sideData = [] }: Pick<FFprobeStream, 'side_data_list'>) => sideData.every(({ side_data_type: type, displaymatrix }) => {
  if (type === 'Frame Cropping') return false;
  if (type !== 'Display Matrix') return true;
  // Three lines of three, each after its number: "00000000:        65536           0           0".
  const values = (displaymatrix ?? '').split('\n').flatMap((line) => line.replace(/^\s*\d+:/u, '').trim().split(/\s+/u).filter((value) => value !== '').map(Number));
  return values.length === plainDisplayMatrix.length && values.every((value, index) => value === plainDisplayMatrix[index]);
});

/**
 * NVIDIA only: a clip whose frames nothing changes goes from the card's decoder straight to its encoder, never through
 * the CPU. The same file byte for byte (compared with 8-bit H.264, HEVC and AV1 at 30 and 60 fps and every encoder
 * setting used here, perf/b10gpuframes.py).
 *
 * With NVIDIA's own decoder (`cuda`), whose frames are copies in a pool that grows. Not Direct3D's: its frames are the
 * decoder's own, which the encoder's look-ahead holds on to. With too few of them, or for AV1 with more than about 32
 * extra, the picture came out scrambled and FFmpeg still reported success, sometimes with every frame counted.
 *
 * 10-bit recordings aren't kept there (their conversion to 8 bits differs), nor anything above 1440p (the frames take
 * graphics memory), nor a recording without a steady frame rate (its frames can't be counted afterwards).
 */
export function canKeepFramesToTheEnd({ encoder, videoStream, sourceFps, duration, rotation }: {
  encoder: SizeLimitedEncoderName,
  videoStream: { codec_name?: string | undefined, pix_fmt?: string | undefined, width?: number | undefined, height?: number | undefined, r_frame_rate?: string | undefined } & Pick<FFprobeStream, 'side_data_list'>,
  sourceFps: number | undefined,
  /** The clip's length in the export. */
  duration: number,
  rotation: number | undefined,
}) {
  if (encoder !== 'h264_nvenc' && encoder !== 'hevc_nvenc' && encoder !== 'av1_nvenc') return false;
  if (!['h264', 'hevc', 'av1'].includes(videoStream.codec_name ?? '') || videoStream.pix_fmt !== 'yuv420p' || !isPictureShownAsStored(videoStream)) return false;
  const pixels = (videoStream.width ?? 0) * (videoStream.height ?? 0);
  if (!(pixels > 0) || pixels > maxFramesToTheEndPixels || ((rotation ?? 0) % 360) !== 0) return false;
  const [numerator, denominator] = (videoStream.r_frame_rate ?? '').split('/').map(Number);
  const nominalFps = numerator! / (denominator ?? 1);
  if (sourceFps == null || !(Math.abs(nominalFps - sourceFps) <= sourceFps * 0.001)) return false;
  return canDropFramesEarly({ duration, fps: sourceFps });
}

/** How many frames FFmpeg says it wrote, from the last of its progress lines. */
export function getLastFrameCount(stderr: string) {
  const last = [...stderr.matchAll(/frame=\s*(\d+)/gu)].at(-1);
  return last != null ? Number(last[1]) : undefined;
}

/** Whether an encode that should have `expected` frames lost some; two may be missing at a clip's ends. */
export const isMissingFrames = ({ frames, expected }: { frames: number | undefined, expected: number }) => frames == null || expected <= 0 || frames < Math.round(expected) - 2;

/**
 * Whether an export's frames can stay on the GPU until `fps` has dropped the ones it doesn't keep (given a source
 * format it can copy off): sped-up clips, and a single clip whose export may lower its frame rate (60 → 30 drops half:
 * 2-min 1080p60 to 720p30 measured 15.1 → 10.0 s in Quality, 14.5 → 9.0 s in Fast, the same frames). Kept there with
 * nothing to drop, a clip exports about as fast as with its frames copied as they're decoded (measured).
 */
export function shouldKeepFramesOnGpu({ videoStream, clips, rotation, lowestFps, mayLowerFps = false }: {
  videoStream: Pick<FFprobeStream, 'side_data_list'>,
  /** Each clip's playback rate and length in the export, in the order they're joined. */
  clips: { rate: number, duration: number }[],
  rotation: number | undefined,
  /** The lowest frame rate the export may have. */
  lowestFps: number | undefined,
  /** A single clip's export may lower the frame rate (a source above the lowered rate). Joins keep their exact path. */
  mayLowerFps?: boolean | undefined,
}) {
  const spedUp = clips.some(({ rate }) => rate > 1);
  // A turned video isn't kept there: FFmpeg turns it with a CPU filter before ours.
  if (clips.length > maxGpuFramesClips || ((rotation ?? 0) % 360) !== 0 || !isPictureShownAsStored(videoStream)) return false;
  if (clips.length === 1) return (spedUp || mayLowerFps) && canDropFramesEarly({ duration: clips[0]!.duration, fps: lowestFps });
  if (!spedUp) return false;
  // concat needs two frames to know a clip's length (one counts as no time), so a sped-up clip shorter than that
  // would move the next join by more.
  return lowestFps != null && lowestFps > 0 && clips.every(({ rate, duration }) => rate <= 1 || duration * lowestFps >= 2);
}

/** Placed right after a clip's `setpts`: the frames to keep at the export's frame rate, copied off the GPU (or left there). */
export function getGpuFramesFilter({ rate, downloadFormat, outputFps, dropToLoweredFps = false }: {
  rate: number,
  /** Undefined: they stay on the GPU to the end. */
  downloadFormat: string | undefined,
  /** The export's frame rate when it's lowered; otherwise the source's, as FFmpeg sees it. */
  outputFps: number | undefined,
  /** A single clip at its own speed drops to a lowered frame rate here too (the export's own `fps` then keeps them all). */
  dropToLoweredFps?: boolean | undefined,
}) {
  const drop = rate > 1 || (dropToLoweredFps && outputFps != null);
  return [...(drop ? [`fps=${outputFps ?? 'source_fps'}`] : []), ...(downloadFormat != null ? ['hwdownload', `format=${downloadFormat}`] : [])].join(',');
}

/**
 * For frames copied off the GPU as they're decoded (no `getGpuFramesFilter`): right after a sped-up clip's `setpts`,
 * the frames to keep at the export's frame rate, so the crop, text and scale after it don't work on the ones the MP4's
 * constant frame rate drops anyway.
 */
export function getFrameDropFilter({ rate, outputFps, duration, keptFps }: {
  rate: number,
  /** The export's frame rate when it's lowered; otherwise `fps` keeps the source's. */
  outputFps: number | undefined,
  /** The clip's length in the export. */
  duration: number,
  /** The frame rate the export keeps (the lowered one, else the source's), if known. */
  keptFps: number | undefined,
}) {
  return rate > 1 && canDropFramesEarly({ duration, fps: keptFps }) ? `fps=${outputFps ?? 'source_fps'}` : undefined;
}

/**
 * Video arguments for a regular export that has to re-encode (text, speed or crop). These aim
 * for visually lossless quality rather than a size, so each encoder uses its quality mode.
 * Measured on a 30 s 1080p60 clip: NVENC took 5.4 s against 20.1 s for x264 at a similar size.
 */
export function getRegularExportVideoArgs(encoder: GpuEncoderName | undefined, { basic = false }: { basic?: boolean | undefined } = {}) {
  switch (encoder) {
    case 'h264_nvenc': {
      // The basic settings leave out the look-ahead and temporal AQ a Maxwell card lacks.
      return ['-c:v', 'h264_nvenc', '-preset', 'p5', '-tune', 'hq', '-profile:v', 'high', '-rc', 'vbr', '-cq', '19', '-b:v', '0', ...(basic ? [] : ['-rc-lookahead', '20']), '-spatial-aq', '1', ...(basic ? [] : ['-temporal-aq', '1']), '-pix_fmt', 'yuv420p'];
    }
    case 'h264_amf': {
      // High profile: AMD's own default is Main.
      return ['-c:v', 'h264_amf', '-usage', 'transcoding', '-quality', 'quality', ...(basic ? [] : ['-profile:v', 'high']), '-rc', 'cqp', '-qp_i', '18', '-qp_p', '20', '-qp_b', '22', '-pix_fmt', 'nv12'];
    }
    case 'h264_qsv': {
      return ['-c:v', 'h264_qsv', '-preset', 'slow', ...(basic ? [] : ['-profile:v', 'high']), '-global_quality', '20', '-pix_fmt', 'nv12'];
    }
    default: {
      // `faster` measured as visually lossless as `medium` at CRF 18, about 40% quicker, files up to ~4% bigger.
      return ['-c:v', 'libx264', '-preset', 'faster', '-crf', '18', '-pix_fmt', 'yuv420p'];
    }
  }
}

/** Which sources count as "the same" when one fails on the GPU: a codec the card lacks, or a bit depth it can't handle. */
export const getSourceFormatKey = ({ codec_name: codec, pix_fmt: format }: { codec_name?: string | undefined, pix_fmt?: string | undefined }) => `${codec}/${format}`;

/**
 * Runs an export, recovering from GPU problems instead of failing it: first by retrying with CPU
 * decoding, then (when `onGpuEncoderFailed` agrees to switch) on the next encoder in line.
 * Errors that are not retryable, such as a user cancel, are rethrown untouched.
 */
export async function runWithGpuFallbacksCore<T>({ hardwareDecode, run, onGpuEncoderFailed, isRetryableFailure, onHardwareDecodeFailed }: {
  hardwareDecode: boolean,
  run: (decodeOnGpu: boolean) => Promise<T>,
  /** Switches to another encoder and resolves true, or resolves false when there is none. */
  onGpuEncoderFailed?: ((error: unknown) => Promise<boolean>) | undefined,
  isRetryableFailure: (error: unknown) => boolean,
  /** Called once a CPU-decoded retry succeeded, which shows the GPU decoder was at fault. */
  onHardwareDecodeFailed: () => void,
}): Promise<T> {
  let useHardwareDecode = hardwareDecode;
  let retriedWithoutHardwareDecode = false;
  for (;;) {
    try {
      // eslint-disable-next-line no-await-in-loop
      const result = await run(useHardwareDecode);
      if (retriedWithoutHardwareDecode) onHardwareDecodeFailed();
      return result;
    } catch (error) {
      if (!isRetryableFailure(error)) throw error;
      if (useHardwareDecode) {
        console.warn('Export failed with GPU decoding; retrying with CPU decoding', error);
        useHardwareDecode = false;
        retriedWithoutHardwareDecode = true;
      } else {
        // eslint-disable-next-line no-await-in-loop
        if (onGpuEncoderFailed == null || !(await onGpuEncoderFailed(error))) throw error;
        // The decoder was not the problem after all; give it back for the next encoder.
        useHardwareDecode = hardwareDecode;
        retriedWithoutHardwareDecode = false;
      }
    }
  }
}
