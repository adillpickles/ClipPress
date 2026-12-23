import type { Dispatch, SetStateAction, ChangeEventHandler, DragEventHandler } from 'react';
import { lazy, Suspense, memo, useId, useState, useMemo, useCallback } from 'react';

import type { IconType } from 'react-icons';
import { GoFileBinary } from 'react-icons/go';
import { FiBook, FiCheckSquare, FiChevronDown, FiEdit2, FiFilm, FiImage, FiInfo, FiMap, FiMoreHorizontal, FiPaperclip, FiPlus, FiScissors, FiShare, FiVolume2 } from 'react-icons/fi';
import { MdSubtitles } from 'react-icons/md';
import type { TFunction } from 'i18next';
import useTranslation from './hooks/useTranslation';

import * as DropdownMenu from './components/DropdownMenu';
import * as Dialog from './components/Dialog';
import AutoExportToggler from './components/AutoExportToggler';
import Select from './components/Select';
import type { FileStream } from './ffmpeg';
import { deleteDispositionValue } from './util';
import {
  defaultAudioGainDb,
  maxAudioGainDb,
  minAudioGainDb,
  getActiveDisposition,
  attachedPicDisposition,
  isGpsStream,
  isSpareSound,
} from './util/streams';
import TagEditor from './components/TagEditor';
import type { FFprobeChapter, FFprobeFormat, FFprobeStream } from '../../common/ffprobe';
import type { CustomTagsByFile, FilesMeta, FormatTimecode, ParamsByStreamId, StreamParams } from './types';
import Button from './components/Button';
import styles from './StreamsSelector.module.css';
import Json5Dialog from './components/Json5Dialog';
import TextInput from './components/TextInput';
import Switch from './components/Switch';
import Slider from './components/Slider';
import SettingRow from './components/SettingRow';
import RevertButton from './components/RevertButton';
import SegmentedControl from './components/SegmentedControl';
import settingsStyles from './components/Settings.module.css';
import getTrackDetails from './trackDetails';

const { basename } = window.require('path');

const GpsMap = lazy(() => import('./components/GpsMap'));


const dispositionOptions = ['default', 'dub', 'original', 'comment', 'lyrics', 'karaoke', 'forced', 'hearing_impaired', 'visual_impaired', 'clean_effects', 'attached_pic', 'captions', 'descriptions', 'dependent', 'metadata'];
const unchangedDispositionValue = 'llc_disposition_unchanged';

type UpdateStreamParams = (fileId: string, streamId: number, setter: (a: StreamParams) => void) => void;

/** What ffprobe says about a file, a track or the chapters, shown as text. */
interface ShownInfo {
  title: string,
  json: unknown,
}

interface EditingStream {
  streamId: number;
  path: string;
}

// eslint-disable-next-line react/display-name
const EditFileDialog = memo(({ editingFile, allFilesMeta, customTagsByFile, setCustomTagsByFile, editingTag, setEditingTag }: {
  editingFile: string,
  allFilesMeta: FilesMeta,
  customTagsByFile: CustomTagsByFile,
  setCustomTagsByFile: Dispatch<SetStateAction<CustomTagsByFile>>,
  editingTag: string | undefined,
  setEditingTag: (tag: string | undefined) => void,
}) => {
  const { t } = useTranslation();

  const { format } = allFilesMeta[editingFile]!;
  const existingTags = format.tags || {};
  const customTags = customTagsByFile[editingFile];

  const onTagsChange = useCallback((keyValues: Record<string, string>) => {
    setCustomTagsByFile((old) => ({ ...old, [editingFile]: { ...old[editingFile], ...keyValues } }));
  }, [editingFile, setCustomTagsByFile]);

  const onTagReset = useCallback((tag: string) => {
    setCustomTagsByFile((old) => {
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const { [tag]: deleted, ...rest } = old[editingFile] || {};
      return { ...old, [editingFile]: rest };
    });
  }, [editingFile, setCustomTagsByFile]);

  return <TagEditor existingTags={existingTags} customTags={customTags} editingTag={editingTag} setEditingTag={setEditingTag} onTagsChange={onTagsChange} onTagReset={onTagReset} addTagTitle={t('Add metadata')} />;
});

const getStreamDispositionsObj = (stream: FFprobeStream) => ((stream && stream.disposition) || {});

const getStreamParams = ({ paramsByStreamId, filePath, streamId }: { paramsByStreamId: ParamsByStreamId, filePath: string, streamId: number }) => (
  paramsByStreamId.get(filePath)?.get(streamId) ?? {}
);

function getStreamEffectiveDisposition(paramsByStreamId: ParamsByStreamId, fileId: string, stream: FFprobeStream) {
  const customDisposition = getStreamParams({ paramsByStreamId, filePath: fileId, streamId: stream.index }).disposition;
  const existingDispositionsObj = getStreamDispositionsObj(stream);

  if (customDisposition) return customDisposition;
  return getActiveDisposition(existingDispositionsObj);
}


function StreamParametersEditor({ stream, streamParams, updateStreamParams }: {
  stream: FFprobeStream,
  streamParams: StreamParams,
  updateStreamParams: (setter: (a: StreamParams) => void) => void,
}) {
  const { t } = useTranslation();
  const id = useId();
  const audioGainDb = streamParams.audioGainDb ?? defaultAudioGainDb;

  const renderFilterSwitch = (param: 'bsfH264Mp4toannexb' | 'bsfHevcMp4toannexb' | 'bsfHevcAudInsert', filterName: string) => (
    <SettingRow label={<code>{filterName}</code>} description={t('Runs this ffmpeg bitstream filter on the track when exporting.')} controlId={`${id}-${param}`}>
      {/* eslint-disable-next-line no-param-reassign */}
      <Switch id={`${id}-${param}`} checked={!!streamParams[param]} onCheckedChange={(checked) => updateStreamParams((params) => { params[param] = checked; })} />
    </SettingRow>
  );

  const hasCodecTag = stream.codec_type === 'video' || stream.codec_type === 'audio';
  if (!hasCodecTag && stream.codec_name !== 'h264' && stream.codec_name !== 'hevc') return null;

  return (
    <div className={settingsStyles['settingsGroup']}>
      <h3 className={settingsStyles['groupTitle']}>{t('Parameters')}</h3>

      {stream.codec_type === 'audio' && (
        <SettingRow
          label={t('Track gain')}
          controlId={`${id}-gain`}
          revert={audioGainDb !== defaultAudioGainDb && (
            <RevertButton
              title={t('Back to {{value}}', { value: '0 dB' })}
              // eslint-disable-next-line no-param-reassign
              onClick={() => updateStreamParams((params) => { params.audioGainDb = undefined; })}
            />
          )}
        >
          <div className={styles['gain']}>
            <Slider
              id={`${id}-gain`}
              min={minAudioGainDb}
              max={maxAudioGainDb}
              step={1}
              value={audioGainDb}
              onChange={(e) => updateStreamParams((params) => {
                // eslint-disable-next-line no-param-reassign
                params.audioGainDb = Number(e.target.value) === defaultAudioGainDb ? undefined : Number(e.target.value);
              })}
            />
            <span className={styles['gainValue']}>{audioGainDb <= minAudioGainDb ? t('Mute') : `${audioGainDb > 0 ? `+${audioGainDb}` : audioGainDb} dB`}</span>
          </div>
        </SettingRow>
      )}

      {hasCodecTag && (
        <SettingRow label={t('Codec tag')} description={t('The four letters a player reads to pick its decoder, such as hvc1. Leave it empty for the usual one.')} controlId={`${id}-codec-tag`}>
          {/* eslint-disable-next-line no-param-reassign */}
          <TextInput id={`${id}-codec-tag`} placeholder={t('Default')} style={{ width: '9rem' }} value={streamParams.tag ?? ''} onChange={(e) => updateStreamParams((params) => { params.tag = e.target.value.trim() === '' ? undefined : e.target.value; })} />
        </SettingRow>
      )}

      {/* https://github.com/mifi/lossless-cut/issues/1680#issuecomment-1682915193 */}
      {stream.codec_name === 'h264' && renderFilterSwitch('bsfH264Mp4toannexb', 'h264_mp4toannexb')}
      {stream.codec_name === 'hevc' && renderFilterSwitch('bsfHevcMp4toannexb', 'hevc_mp4toannexb')}
      {stream.codec_name === 'hevc' && renderFilterSwitch('bsfHevcAudInsert', 'hevc_metadata=aud=insert')}
    </div>
  );
}

// eslint-disable-next-line react/display-name
const EditStreamDialog = memo(({ editingStream: { streamId: editingStreamId, path: editingFile }, setEditingStream, allFilesMeta, paramsByStreamId, updateStreamParams }: {
  editingStream: EditingStream,
  setEditingStream: Dispatch<SetStateAction<EditingStream | undefined>>,
  allFilesMeta: FilesMeta,
  paramsByStreamId: ParamsByStreamId,
  updateStreamParams: UpdateStreamParams,
}) => {
  const { t } = useTranslation();
  const [editingTag, setEditingTag] = useState<string>();

  const { streams } = allFilesMeta[editingFile]!;
  const editingStream = useMemo(() => streams.find((s) => s.index === editingStreamId), [streams, editingStreamId]);

  const existingTags = useMemo(() => editingStream?.tags ?? {}, [editingStream]);

  const streamParams = useMemo(() => getStreamParams({ paramsByStreamId, filePath: editingFile, streamId: editingStreamId }) ?? {}, [editingFile, editingStreamId, paramsByStreamId]);
  const customTags = useMemo(() => streamParams.customTags, [streamParams]);

  const onTagsChange = useCallback((keyValues: Record<string, string>) => {
    updateStreamParams(editingFile, editingStreamId, (params) => {
      // eslint-disable-next-line no-param-reassign
      if (params.customTags == null) params.customTags = {};
      const tags = params.customTags;
      Object.entries(keyValues).forEach(([tag, value]) => {
        tags[tag] = value;
      });
    });
  }, [editingFile, editingStreamId, updateStreamParams]);

  const onTagReset = useCallback((tag: string) => {
    updateStreamParams(editingFile, editingStreamId, (params) => {
      if (params.customTags == null) return;
      // todo
      // eslint-disable-next-line no-param-reassign, @typescript-eslint/no-dynamic-delete
      delete params.customTags[tag];
    });
  }, [editingFile, editingStreamId, updateStreamParams]);

  return (
    <Dialog.Root open={editingStream != null} onOpenChange={(v) => v === false && setEditingStream(undefined)}>
      <Dialog.Portal>
        <Dialog.Overlay />
        <Dialog.Content style={{ width: '32rem' }} aria-describedby={undefined}>
          <Dialog.Title>{t('Edit track {{trackNum}} metadata', { trackNum: editingStream && (editingStream.index + 1) })}</Dialog.Title>

          {editingStream != null && <StreamParametersEditor stream={editingStream} streamParams={streamParams} updateStreamParams={(setter) => updateStreamParams(editingFile, editingStreamId, setter)} />}

          <h3 className={[settingsStyles['groupTitle'], styles['tagsTitle']].join(' ')}>{t('Tags')}</h3>
          <TagEditor existingTags={existingTags} customTags={customTags} editingTag={editingTag} setEditingTag={setEditingTag} onTagsChange={onTagsChange} onTagReset={onTagReset} addTagTitle={t('Add metadata')} />

          <Dialog.CloseButton />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
});

/** A track's icon and what to call it, on its own and in the middle of a sentence. */
function getTrackKind({ codec_type: codecType }: FFprobeStream, disposition: string | undefined, t: TFunction): { Icon: IconType, kind: string, codecTypeHuman: string } {
  switch (codecType) {
    case 'audio': { return { Icon: FiVolume2, kind: t('Audio'), codecTypeHuman: t('audio') }; }
    case 'video': {
      if (disposition === attachedPicDisposition) return { Icon: FiImage, kind: t('Thumbnail'), codecTypeHuman: t('thumbnail') };
      return { Icon: FiFilm, kind: t('Video'), codecTypeHuman: t('video') };
    }
    case 'subtitle': { return { Icon: MdSubtitles, kind: t('Subtitles'), codecTypeHuman: t('subtitle') }; }
    case 'attachment': { return { Icon: FiPaperclip, kind: t('Attachment'), codecTypeHuman: t('attachment') }; }
    default: { return { Icon: GoFileBinary, kind: codecType, codecTypeHuman: codecType }; }
  }
}

// eslint-disable-next-line react/display-name
const Stream = memo(({ filePath, stream, onToggle, toggleCopyStreamIds, copyStream, fileDuration, setEditingStream, onExtractStreamPress, paramsByStreamId, updateStreamParams, formatTimecode, loadSubtitleTrackToSegments, setInfo, setGpsTrack }: {
  filePath: string,
  stream: FileStream,
  onToggle: (a: number) => void,
  toggleCopyStreamIds: (filter: (a: FFprobeStream) => boolean) => void,
  copyStream: boolean,
  fileDuration: number | undefined,
  setEditingStream: (a: EditingStream) => void,
  onExtractStreamPress?: () => void,
  paramsByStreamId: ParamsByStreamId,
  updateStreamParams: UpdateStreamParams,
  formatTimecode: FormatTimecode,
  loadSubtitleTrackToSegments?: (index: number) => void,
  setInfo: (info: ShownInfo) => void,
  setGpsTrack: (track: { path: string, streamIndex: number }) => void,
}) => {
  const { t } = useTranslation();

  const effectiveDisposition = useMemo(() => getStreamEffectiveDisposition(paramsByStreamId, filePath, stream), [filePath, paramsByStreamId, stream]);
  const { customTags } = getStreamParams({ paramsByStreamId, filePath, streamId: stream.index });

  const { Icon, kind, codecTypeHuman } = getTrackKind(stream, effectiveDisposition, t);

  const num = stream.index + 1;
  // Its name as the export writes it, so an edited title or language shows here too.
  const title = customTags?.['title'] ?? stream.tags?.title;
  const details = [
    ...(title ? [kind] : []),
    ...getTrackDetails(stream, {
      language: customTags?.['language'] ?? stream.tags?.language,
      fileDuration,
      formatDuration: (seconds) => formatTimecode({ seconds, shorten: true }),
      formatFrames: (count) => t('{{numFrames}} frames', { numFrames: count, count }),
    }),
  ].join(' · ');

  const onDispositionChange = useCallback<ChangeEventHandler<HTMLSelectElement>>((e) => {
    let newDisposition: string;
    if (dispositionOptions.includes(e.target.value)) {
      newDisposition = e.target.value;
    } else if (e.target.value === deleteDispositionValue) {
      newDisposition = deleteDispositionValue; // needs a separate value (not a real disposition)
    } // else unchanged (undefined)

    updateStreamParams(filePath, stream.index, (params) => {
      // eslint-disable-next-line no-param-reassign
      params.disposition = newDisposition;
    });
  }, [filePath, updateStreamParams, stream.index]);

  const infoTitle = t('Track {{num}} info', { num });

  return (
    <div className={[styles['track'], ...(copyStream ? [styles['trackOn']] : [])].join(' ')}>
      <button type="button" className={styles['trackToggle']} aria-pressed={copyStream} onClick={() => onToggle(stream.index)}>
        <Icon aria-hidden className={styles['trackIcon']} />
        <span className={styles['trackNum']}>{num}</span>
        <span className={styles['trackText']} title={`${title || kind} · ${details}`} data-tip-if-cut="">
          <span className={styles['trackName']} data-cuttable="">{title || kind}</span>
          <span className={styles['trackDetails']} data-cuttable="">{details}</span>
        </span>
      </button>

      <Select value={effectiveDisposition || unchangedDispositionValue} aria-label={t('Disposition')} onChange={onDispositionChange}>
        <option value={unchangedDispositionValue}>{t('Unchanged')}</option>
        <option value={deleteDispositionValue}>{t('Remove')}</option>

        {dispositionOptions.map((key) => (
          <option key={key} value={key}>{key}</option>
        ))}
      </Select>

      <DropdownMenu.Root>
        <DropdownMenu.Trigger asChild>
          <Button variant="ghost" style={{ padding: 0, width: '2rem' }} aria-label={t('More options')}><FiMoreHorizontal aria-hidden /></Button>
        </DropdownMenu.Trigger>

        <DropdownMenu.Portal>
          <DropdownMenu.Content sideOffset={5} align="end">
            <DropdownMenu.Item onSelect={() => setInfo({ title: infoTitle, json: stream })}>
              <FiInfo aria-hidden />
              {infoTitle}
            </DropdownMenu.Item>

            <DropdownMenu.Item onSelect={() => setEditingStream({ streamId: stream.index, path: filePath })}>
              <FiEdit2 aria-hidden />
              {t('Edit track metadata')}
            </DropdownMenu.Item>

            <DropdownMenu.Separator />

            {onExtractStreamPress && (
              <DropdownMenu.Item onSelect={onExtractStreamPress}>
                <FiShare aria-hidden />
                {t('Extract this track as file')}
              </DropdownMenu.Item>
            )}

            {stream.codec_type === 'subtitle' && loadSubtitleTrackToSegments != null && (
              <DropdownMenu.Item onSelect={() => loadSubtitleTrackToSegments(stream.index)}>
                <FiScissors aria-hidden />
                {t('Create segments from subtitles')}
              </DropdownMenu.Item>
            )}

            {isGpsStream(stream) && (
              <DropdownMenu.Item onSelect={() => setGpsTrack({ path: filePath, streamIndex: stream.index })}>
                <FiMap aria-hidden />
                {t('Show GPS map')}
              </DropdownMenu.Item>
            )}

            <DropdownMenu.Item onSelect={() => toggleCopyStreamIds((s) => s.codec_type === stream.codec_type)}>
              <FiCheckSquare aria-hidden />
              {t('Toggle {{type}} tracks', { type: codecTypeHuman })}
            </DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
    </div>
  );
});

function FileHeading({ path, format, chapters, keptCount, trackCount, onRemoveClick, onEditClick, toggleCopyAllStreams, onExtractAllStreamsPress, changeEnabledStreamsFilter, setInfo }: {
  path: string,
  format: FFprobeFormat | undefined,
  chapters?: FFprobeChapter[] | undefined,
  keptCount: number,
  trackCount: number,
  onRemoveClick?: (() => void) | undefined,
  onEditClick?: (() => void) | undefined,
  toggleCopyAllStreams: () => void,
  onExtractAllStreamsPress?: () => Promise<void>,
  changeEnabledStreamsFilter?: (() => void) | undefined,
  setInfo: (info: ShownInfo) => void,
}) {
  const { t } = useTranslation();

  return (
    <div className={styles['fileHeading']}>
      <div className={styles['fileText']}>
        <div className={styles['fileName']} title={path}>{basename(path)}</div>
        <div className={styles['fileMeta']}>{t('Keeping {{kept}} of {{count}} tracks', { kept: keptCount, count: trackCount })}</div>
      </div>

      <div className={styles['fileActions']}>
        <Button size="sm" onClick={toggleCopyAllStreams}>{t('Toggle all')}</Button>
        {changeEnabledStreamsFilter && <Button size="sm" onClick={changeEnabledStreamsFilter}>{t('Filter…')}</Button>}
        {onRemoveClick && <Button size="sm" onClick={onRemoveClick}>{t('Remove')}</Button>}

        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild>
            <Button size="sm">{t('File')} <FiChevronDown aria-hidden /></Button>
          </DropdownMenu.Trigger>

          <DropdownMenu.Portal>
            <DropdownMenu.Content sideOffset={5} align="end">
              <DropdownMenu.Item onSelect={() => setInfo({ title: t('File info'), json: format })}>
                <FiInfo aria-hidden />
                {t('File info')}
              </DropdownMenu.Item>
              {chapters != null && chapters.length > 0 && (
                <DropdownMenu.Item onSelect={() => setInfo({ title: t('Chapters'), json: chapters })}>
                  <FiBook aria-hidden />
                  {t('Chapters')}
                </DropdownMenu.Item>
              )}
              {onEditClick && (
                <DropdownMenu.Item onSelect={onEditClick}>
                  <FiEdit2 aria-hidden />
                  {t('Edit file metadata')}
                </DropdownMenu.Item>
              )}
              {onExtractAllStreamsPress && (
                <>
                  <DropdownMenu.Separator />
                  <DropdownMenu.Item onSelect={onExtractAllStreamsPress}>
                    <FiShare aria-hidden />
                    {t('Export each track as individual files')}
                  </DropdownMenu.Item>
                </>
              )}
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      </div>
    </div>
  );
}

function StreamsSelector({
  mainFilePath, mainFileFormat, mainFileStreams, mainFileChapters, isCopyingStreamId, toggleCopyStreamId, setCopyStreamIdsForPath, onExtractStreamPress, onExtractAllStreamsPress, allFilesMeta, externalFilesMeta, setExternalFilesMeta, showAddStreamSourceDialog, shortestFlag, setShortestFlag, nonCopiedExtraStreams, customTagsByFile, setCustomTagsByFile, paramsByStreamId, updateStreamParams, formatTimecode, loadSubtitleTrackToSegments, toggleCopyStreamIds, changeEnabledStreamsFilter, toggleCopyAllStreamsForPath, onStreamSourceFileDrop,
  simpleMode, lockedPicture,
}: {
  mainFilePath: string,
  mainFileFormat: FFprobeFormat | undefined,
  mainFileStreams: FileStream[],
  mainFileChapters: FFprobeChapter[] | undefined,
  isCopyingStreamId: (path: string | undefined, streamId: number) => boolean,
  toggleCopyStreamId: (path: string, index: number) => void,
  setCopyStreamIdsForPath: (path: string, cb: (a: Record<string, boolean>) => Record<string, boolean>) => void,
  onExtractStreamPress: (index: number) => void,
  onExtractAllStreamsPress: () => Promise<void>,
  allFilesMeta: FilesMeta,
  externalFilesMeta: FilesMeta,
  setExternalFilesMeta: Dispatch<SetStateAction<FilesMeta>>,
  showAddStreamSourceDialog: () => Promise<void>,
  shortestFlag: boolean,
  setShortestFlag: Dispatch<SetStateAction<boolean>>,
  nonCopiedExtraStreams: FFprobeStream[],
  customTagsByFile: CustomTagsByFile,
  setCustomTagsByFile: Dispatch<SetStateAction<CustomTagsByFile>>,
  paramsByStreamId: ParamsByStreamId,
  updateStreamParams: UpdateStreamParams,
  formatTimecode: FormatTimecode,
  loadSubtitleTrackToSegments: (index: number) => void,
  toggleCopyStreamIds: (path: string, filter: (a: FFprobeStream) => boolean) => void,
  changeEnabledStreamsFilter: () => void,
  toggleCopyAllStreamsForPath: (path: string) => void,
  onStreamSourceFileDrop: DragEventHandler<HTMLDivElement>,
  simpleMode: boolean,
  /** The recording's picture the export can't leave out, and why: its row stays on, as its chip in the export options. */
  lockedPicture?: { index: number, hint: string } | undefined,
}) {
  const [editingFile, setEditingFile] = useState<string>();
  const [editingStream, setEditingStream] = useState<EditingStream>();
  const [editingTag, setEditingTag] = useState<string>();
  const [info, setInfo] = useState<ShownInfo>();
  const [gpsTrack, setGpsTrack] = useState<{ path: string, streamIndex: number }>();
  const { t } = useTranslation();

  function getFormatDuration(format: FFprobeFormat | undefined) {
    if (!format || !format.duration) return undefined;
    const parsed = parseFloat(format.duration);
    if (Number.isNaN(parsed)) return undefined;
    return parsed;
  }

  function removeFile(path: string) {
    setCopyStreamIdsForPath(path, () => ({}));
    setExternalFilesMeta((old) => {
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const { [path]: val, ...rest } = old;
      return rest;
    });
  }

  const externalFilesEntries = Object.entries(externalFilesMeta);
  const simpleModeStreams = useMemo(
    // A sound only advanced mode offers (isSpareSound) shows here once it's kept.
    () => mainFileStreams.filter((stream) => stream.codec_type === 'video' || (stream.codec_type === 'audio' && (!isSpareSound(stream, mainFileStreams) || isCopyingStreamId(mainFilePath, stream.index)))),
    [isCopyingStreamId, mainFilePath, mainFileStreams],
  );

  if (simpleMode) {
    // The recording's own tracks, then each added file's (from the open-file question's Add buttons), each a switch.
    const groups = [
      { path: mainFilePath, name: undefined, streams: simpleModeStreams },
      ...externalFilesEntries.map(([path, { streams }]) => ({
        path,
        name: basename(path),
        streams: streams.filter((stream) => stream.codec_type === 'video' || (stream.codec_type === 'audio' && (!isSpareSound(stream, streams) || isCopyingStreamId(path, stream.index)))),
      })),
    ];
    const getLabel = (streams: FFprobeStream[], stream: FFprobeStream) => {
      const sameKind = streams.filter((other) => other.codec_type === stream.codec_type);
      const number = sameKind.length > 1 ? sameKind.indexOf(stream) + 1 : undefined;
      if (stream.codec_type === 'video') return number != null ? t('Picture {{number}}', { number }) : t('Picture');
      return number != null ? t('Sound {{number}}', { number }) : t('Sound');
    };

    return (
      <div className={styles['simpleGroups']}>
        {groups.map(({ path, name, streams }) => (
          <section key={path} className={styles['simpleGroup']}>
            {groups.length > 1 && (
              <div className={styles['simpleGroupHeader']}>
                <span className={styles['simpleGroupName']} title={name}>{name != null ? t('Added from {{name}}', { name }) : t('This recording')}</span>
                {name != null && <button type="button" className={styles['simpleRemove']} onClick={() => removeFile(path)}>{t('Remove')}</button>}
              </div>
            )}
            {streams.map((stream) => {
              const label = getLabel(streams, stream);
              const Icon = stream.codec_type === 'video' ? FiFilm : FiVolume2;
              // As in the export options: blue is in the export, grey is left out; the recording's picture locked on when
              // the export needs it, saying why.
              const locked = lockedPicture != null && path === mainFilePath && stream.index === lockedPicture.index;
              const kept = locked || isCopyingStreamId(path, stream.index);
              return (
                <button
                  key={stream.index}
                  type="button"
                  aria-pressed={kept}
                  aria-disabled={locked}
                  title={locked ? lockedPicture.hint : undefined}
                  className={[styles['simpleRow'], ...(kept ? [styles['simpleRowOn']] : []), ...(locked ? [styles['simpleRowLocked']] : [])].join(' ')}
                  onClick={locked ? undefined : () => toggleCopyStreamId(path, stream.index)}
                >
                  <Icon aria-hidden className={styles['simpleRowIcon']} />
                  <span className={styles['simpleRowLabel']}>{label}</span>
                </button>
              );
            })}
          </section>
        ))}
      </div>
    );
  }

  const files = [
    { path: mainFilePath, streams: mainFileStreams, format: mainFileFormat, isMain: true },
    ...externalFilesEntries.map(([path, { streams, format }]) => ({ path, streams, format, isMain: false })),
  ];

  return (
    <div onDrop={onStreamSourceFileDrop}>
      {files.map(({ path, streams, format, isMain }) => (
        <section key={path} className={styles['file']}>
          {/* We only support editing main file metadata for now */}
          <FileHeading
            path={path}
            format={format}
            chapters={isMain ? mainFileChapters : undefined}
            keptCount={streams.filter((stream) => isCopyingStreamId(path, stream.index)).length}
            trackCount={streams.length}
            onRemoveClick={isMain ? undefined : () => removeFile(path)}
            onEditClick={isMain ? () => setEditingFile(path) : undefined}
            toggleCopyAllStreams={() => toggleCopyAllStreamsForPath(path)}
            changeEnabledStreamsFilter={isMain ? changeEnabledStreamsFilter : undefined}
            setInfo={setInfo}
            // eslint-disable-next-line react/jsx-props-no-spreading
            {...(isMain && { onExtractAllStreamsPress })}
          />

          <div className={styles['columnName']}>{t('Disposition')}</div>

          <div className={styles['tracks']}>
            {streams.map((stream) => (
              <Stream
                key={stream.index}
                filePath={path}
                stream={stream}
                copyStream={isCopyingStreamId(path, stream.index)}
                onToggle={(streamId) => toggleCopyStreamId(path, streamId)}
                toggleCopyStreamIds={(filter: (a: FFprobeStream) => boolean) => toggleCopyStreamIds(path, filter)}
                setEditingStream={setEditingStream}
                fileDuration={getFormatDuration(format)}
                paramsByStreamId={paramsByStreamId}
                updateStreamParams={updateStreamParams}
                formatTimecode={formatTimecode}
                setInfo={setInfo}
                setGpsTrack={setGpsTrack}
                // eslint-disable-next-line react/jsx-props-no-spreading
                {...(isMain && { onExtractStreamPress: () => onExtractStreamPress(stream.index), loadSubtitleTrackToSegments })}
              />
            ))}
          </div>
        </section>
      ))}

      <Button onClick={showAddStreamSourceDialog}><FiPlus aria-hidden /> {t('Include more tracks from other file')}</Button>

      {(nonCopiedExtraStreams.length > 0 || externalFilesEntries.length > 0) && (
        <div className={styles['fileOptions']}>
          {nonCopiedExtraStreams.length > 0 && (
            <SettingRow
              label={t('Tracks that cannot be cut')}
              description={t('Data tracks such as GoPro GPS or telemetry.')}
              details={t("They can't be cut, so an export can't copy them. Extract saves them to their own files; Discard leaves them out.")}
              controlId="tracks-uncuttable"
            >
              <AutoExportToggler id="tracks-uncuttable" />
            </SettingRow>
          )}

          {externalFilesEntries.length > 0 && (
            <SettingRow label={t('Length of the output file')} description={t('When the tracks have different lengths, the file is as long as the longest or the shortest of them.')}>
              <SegmentedControl<'longest' | 'shortest'>
                ariaLabel={t('Length of the output file')}
                fullWidth={false}
                value={shortestFlag ? 'shortest' : 'longest'}
                onChange={(value) => setShortestFlag(value === 'shortest')}
                options={[{ value: 'longest', label: t('Longest') }, { value: 'shortest', label: t('Shortest') }]}
              />
            </SettingRow>
          )}
        </div>
      )}

      {info != null && <Json5Dialog title={info.title} json={info.json} onClose={() => setInfo(undefined)} />}

      {gpsTrack != null && (
        <Dialog.Root defaultOpen onOpenChange={(v) => v === false && setGpsTrack(undefined)}>
          <Dialog.Portal>
            <Dialog.Overlay />
            <Dialog.Content aria-describedby={undefined}>
              <Dialog.Title>{t('GPS track')}</Dialog.Title>
              <Suspense fallback={<div>{t('Loading...')}</div>}>
                <GpsMap filePath={gpsTrack.path} streamIndex={gpsTrack.streamIndex} />
              </Suspense>
              <Dialog.CloseButton />
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
      )}

      {editingFile != null && (
        <Dialog.Root defaultOpen onOpenChange={(v) => v === false && setEditingFile(undefined)}>
          <Dialog.Portal>
            <Dialog.Overlay />
            <Dialog.Content style={{ width: '32rem' }} aria-describedby={undefined}>
              <Dialog.Title>{t('Edit file metadata')}</Dialog.Title>

              <EditFileDialog editingFile={editingFile} editingTag={editingTag} setEditingTag={setEditingTag} allFilesMeta={allFilesMeta} customTagsByFile={customTagsByFile} setCustomTagsByFile={setCustomTagsByFile} />

              <Dialog.CloseButton />
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
      )}

      {editingStream != null && (
        <EditStreamDialog
          editingStream={editingStream}
          setEditingStream={setEditingStream}
          allFilesMeta={allFilesMeta}
          paramsByStreamId={paramsByStreamId}
          updateStreamParams={updateStreamParams}
        />
      )}
    </div>
  );
}

export default memo(StreamsSelector);
