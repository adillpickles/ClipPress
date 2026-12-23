import type { MouseEventHandler } from 'react';
import { memo, useCallback, useState } from 'react';
import { FaUndo } from 'react-icons/fa';
import { FiVolume2, FiVolumeX } from 'react-icons/fi';
import useTranslation from '../hooks/useTranslation';

import AnchoredPopover from './AnchoredPopover';
import IconButton from './IconButton';
import PreviewButton from './PreviewButton';
import Slider from './Slider';
import styles from './VolumeControl.module.css';
import { useStoredValue } from '../valueStore';
import type { ValueStore } from '../valueStore';
import {
  defaultAudioGainDb,
  isMutedAudioGain,
  maxAudioGainDb,
  minAudioGainDb,
} from '../util/streams';

interface AudioGainControl {
  streamIndex: number,
  label: string,
  audioGainDb: number,
}

interface VolumeControlProps {
  playbackVolume: number,
  setPlaybackVolume: (a: number) => void,
  onToggleMutedClick: () => void,
  audioGainControls?: AudioGainControl[] | undefined,
  onAudioGainChange?: ((streamIndex: number, audioGainDb: number) => void) | undefined,
}

function formatAudioGain(audioGainDb: number, t: (key: string) => string) {
  if (isMutedAudioGain(audioGainDb)) return t('Muted');
  return `${audioGainDb > 0 ? `+${audioGainDb}` : audioGainDb} dB`;
}

/** Advanced mode's volume button on the preview: each track's gain (exported too) and the preview's own volume. */
function VolumeControl({
  playbackVolume,
  setPlaybackVolume,
  onToggleMutedClick,
  audioGainControls = [],
  onAudioGainChange,
}: VolumeControlProps) {
  // The button, while its popover is open.
  const [anchor, setAnchor] = useState<HTMLButtonElement>();
  const { t } = useTranslation();

  const close = useCallback(() => setAnchor(undefined), []);
  const toggle = useCallback<MouseEventHandler<HTMLButtonElement>>((e) => {
    const button = e.currentTarget;
    setAnchor((open) => (open == null ? button : undefined));
  }, []);

  const muted = playbackVolume === 0;
  const VolumeIcon = muted ? FiVolumeX : FiVolume2;
  const percent = Math.round(playbackVolume * 100);

  return (
    <>
      <PreviewButton title={t('Preview volume and track volume')} expanded={anchor != null} onClick={toggle}>
        <VolumeIcon aria-hidden />
      </PreviewButton>

      {anchor != null && (
        <AnchoredPopover anchor={anchor} onClose={close} label={t('Preview volume and track volume')} keyboardFocus>
          {audioGainControls.length > 0 && (
            <div className={styles['section']}>
              <div className={styles['heading']}>
                <span className={styles['title']}>{t('Track volume')}</span>
                <span className={styles['note']}>{t('Also in the export')}</span>
              </div>
              {audioGainControls.map(({ streamIndex, label, audioGainDb }) => (
                <div key={streamIndex} className={styles['row']}>
                  <span className={styles['label']} title={label}>{label}</span>
                  <Slider
                    className={styles['slider']}
                    min={minAudioGainDb}
                    max={maxAudioGainDb}
                    step={1}
                    value={audioGainDb}
                    aria-label={label}
                    aria-valuetext={formatAudioGain(audioGainDb, t)}
                    onChange={(e) => onAudioGainChange?.(streamIndex, Number(e.target.value))}
                  />
                  <span className={styles['value']}>{formatAudioGain(audioGainDb, t)}</span>
                  <IconButton small title={t('Reset gain')} disabled={audioGainDb === defaultAudioGainDb} onClick={() => onAudioGainChange?.(streamIndex, defaultAudioGainDb)}>
                    <FaUndo aria-hidden />
                  </IconButton>
                </div>
              ))}
            </div>
          )}

          <div className={styles['section']}>
            <div className={styles['heading']}>
              <span className={styles['title']}>{t('Preview volume')}</span>
              <span className={styles['note']}>{t('Only what you hear here')}</span>
            </div>
            <div className={styles['row']}>
              <IconButton pressed={muted} title={muted ? t('Unmute preview') : t('Mute preview')} onClick={onToggleMutedClick}>
                <VolumeIcon aria-hidden />
              </IconButton>
              <Slider
                className={styles['slider']}
                min={0}
                max={100}
                value={playbackVolume * 100}
                aria-label={t('Preview volume')}
                aria-valuetext={`${percent}%`}
                onChange={(e) => setPlaybackVolume(Number(e.target.value) / 100)}
              />
              <span className={styles['value']}>{`${percent}%`}</span>
              {/* As wide as the tracks' reset button, so the sliders end in line. */}
              {audioGainControls.length > 0 && <span className={styles['resetRoom']} />}
            </div>
          </div>
        </AnchoredPopover>
      )}
    </>
  );
}

/** Reads the volume itself, so changing it draws this and not the whole editor. */
function StoredVolumeControl({ playbackVolume, ...props }: Omit<VolumeControlProps, 'playbackVolume'> & { playbackVolume: ValueStore<number> }) {
  // eslint-disable-next-line react/jsx-props-no-spreading
  return <VolumeControl {...props} playbackVolume={useStoredValue(playbackVolume)} />;
}

export default memo(StoredVolumeControl);
