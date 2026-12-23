import type { ChangeEventHandler, ChangeEvent, MouseEventHandler } from 'react';
import { memo, useState, useCallback } from 'react';
import { LuCaptions } from 'react-icons/lu';
import useTranslation from '../hooks/useTranslation';

import AnchoredPopover from './AnchoredPopover';
import PreviewButton from './PreviewButton';
import Select from './Select';
import Switch from './Switch';
import styles from './PlaybackStreamSelector.module.css';
import type { FFprobeStream } from '../../../common/ffprobe';


/** Advanced mode's track button on the preview: which video, sound and subtitle tracks it plays. */
function PlaybackStreamSelector({
  subtitleStreams,
  videoStreams,
  audioStreams,
  activeSubtitleStreamIndex,
  activeVideoStreamIndex,
  activeAudioStreamIndexes,
  onActiveSubtitleChange,
  onActiveVideoStreamChange,
  onActiveAudioStreamsChange,
}: {
  subtitleStreams: FFprobeStream[],
  videoStreams: FFprobeStream[],
  audioStreams: FFprobeStream[],
  activeSubtitleStreamIndex?: number | undefined,
  activeVideoStreamIndex?: number | undefined,
  activeAudioStreamIndexes: Set<number>,
  onActiveSubtitleChange: (a?: number | undefined) => void,
  onActiveVideoStreamChange: (a?: number | undefined) => void,
  onActiveAudioStreamsChange: (a: Set<number>) => void,
}) {
  // The button, while its popover is open.
  const [anchor, setAnchor] = useState<HTMLButtonElement>();

  const { t } = useTranslation();

  const close = useCallback(() => setAnchor(undefined), []);
  const toggle = useCallback<MouseEventHandler<HTMLButtonElement>>((e) => {
    const button = e.currentTarget;
    setAnchor((open) => (open == null ? button : undefined));
  }, []);

  const onChange = useCallback((e: ChangeEvent<HTMLSelectElement>, fn: (a: number | undefined) => void) => {
    const index = e.target.value ? parseInt(e.target.value, 10) : undefined;
    fn(index);
    e.target.blur();
  }, []);

  const onActiveSubtitleChange2 = useCallback<ChangeEventHandler<HTMLSelectElement>>((e) => onChange(e, onActiveSubtitleChange), [onActiveSubtitleChange, onChange]);
  const onActiveVideoStreamChange2 = useCallback<ChangeEventHandler<HTMLSelectElement>>((e) => onChange(e, onActiveVideoStreamChange), [onActiveVideoStreamChange, onChange]);
  const handleActiveAudioStreamsChange = useCallback((index: number, checked: boolean) => {
    const newActiveAudioStreamIndexes = new Set(activeAudioStreamIndexes);
    if (checked) newActiveAudioStreamIndexes.add(index);
    else newActiveAudioStreamIndexes.delete(index);
    onActiveAudioStreamsChange(newActiveAudioStreamIndexes);
  }, [activeAudioStreamIndexes, onActiveAudioStreamsChange]);

  const title = t('Tracks in the preview');

  return (
    <>
      <PreviewButton title={title} expanded={anchor != null} onClick={toggle}>
        <LuCaptions aria-hidden />
      </PreviewButton>

      {anchor != null && (
        <AnchoredPopover anchor={anchor} onClose={close} label={title} keyboardFocus>
          {subtitleStreams.length > 0 && (
            <div className={styles['field']}>
              <span className={styles['title']}>{t('Subtitle')}</span>
              <Select aria-label={t('Subtitle')} value={activeSubtitleStreamIndex ?? ''} onChange={onActiveSubtitleChange2}>
                <option value="">{t('Default')}</option>
                {subtitleStreams.map((stream, i) => (
                  <option key={stream.index} value={stream.index}>#{i + 1} (id {stream.index + 1}) {stream.tags?.language}</option>
                ))}
              </Select>
            </div>
          )}

          {videoStreams.length > 0 && (
            <div className={styles['field']}>
              <span className={styles['title']}>{t('Video track')}</span>
              <Select aria-label={t('Video track')} value={activeVideoStreamIndex ?? ''} onChange={onActiveVideoStreamChange2}>
                <option value="">{t('Default')}</option>
                {videoStreams.map((stream, i) => (
                  <option key={stream.index} value={stream.index}>#{i + 1} (id {stream.index + 1}) {stream.codec_name}</option>
                ))}
              </Select>
            </div>
          )}

          {audioStreams.length > 0 && (
            <div className={styles['field']}>
              <span className={styles['title']}>{t('Audio track')}</span>
              {audioStreams.map((audioStream, i) => (
                <label key={audioStream.index} htmlFor={`preview-audio-${audioStream.index}`} className={styles['track']}>
                  <Switch
                    id={`preview-audio-${audioStream.index}`}
                    checked={activeAudioStreamIndexes.has(audioStream.index)}
                    onCheckedChange={(checked) => handleActiveAudioStreamsChange(audioStream.index, checked)}
                  />
                  <span>
                    #{i + 1} <span className={styles['trackDetails']}>(id {audioStream.index + 1}) {audioStream.codec_name} {audioStream.tags?.language}</span>
                  </span>
                </label>
              ))}
            </div>
          )}
        </AnchoredPopover>
      )}
    </>
  );
}

export default memo(PlaybackStreamSelector);
