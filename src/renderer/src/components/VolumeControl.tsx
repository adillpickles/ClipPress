import type { ChangeEventHandler } from 'react';
import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { FaUndo, FaVolumeMute, FaVolumeUp } from 'react-icons/fa';
import { useTranslation } from 'react-i18next';

import Button from './Button';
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
  if (isMutedAudioGain(audioGainDb)) return t('Mute');
  return `${audioGainDb > 0 ? `+${audioGainDb}` : audioGainDb} dB`;
}

function VolumeControl({
  playbackVolume,
  setPlaybackVolume,
  onToggleMutedClick,
  audioGainControls = [],
  onAudioGainChange,
}: VolumeControlProps) {
  const [isOpen, setIsOpen] = useState(false);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const { t } = useTranslation();

  useEffect(() => {
    if (!isOpen) return undefined;

    const handlePointerDown = (event: MouseEvent) => {
      if (wrapperRef.current?.contains(event.target as Node)) return;
      setIsOpen(false);
    };

    window.addEventListener('mousedown', handlePointerDown);
    return () => window.removeEventListener('mousedown', handlePointerDown);
  }, [isOpen]);

  const onVolumeChange = useCallback<ChangeEventHandler<HTMLInputElement>>((e) => {
    setPlaybackVolume(Number(e.target.value) / 100);
  }, [setPlaybackVolume]);

  const VolumeIcon = playbackVolume === 0 ? FaVolumeMute : FaVolumeUp;

  return (
    <div ref={wrapperRef} className={styles['wrapper']}>
      {isOpen && (
        <div className={styles['popover']}>
          {audioGainControls.length > 0 && (
            <div className={styles['section']}>
              <div className={styles['sectionLabel']}>{t('Track volume')}</div>
              <div className={styles['gainList']}>
                {audioGainControls.map(({ streamIndex, label, audioGainDb }) => (
                  <div key={streamIndex} className={styles['gainItem']}>
                    <div className={styles['gainHeader']}>
                      <div className={styles['gainLabel']}>{label}</div>
                      <div className={styles['value']}>
                        {formatAudioGain(audioGainDb, t)}
                      </div>
                      <button
                        type="button"
                        className={styles['resetButton']}
                        title={t('Reset gain')}
                        aria-label={t('Reset gain')}
                        onClick={() => onAudioGainChange?.(streamIndex, defaultAudioGainDb)}
                      >
                        <FaUndo size={11} />
                      </button>
                    </div>
                    <input
                      className={styles['slider']}
                      type="range"
                      min={minAudioGainDb}
                      max={maxAudioGainDb}
                      step={1}
                      value={audioGainDb}
                      onChange={(e) => onAudioGainChange?.(streamIndex, Number(e.target.value))}
                    />
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className={`${styles['section']} ${styles['previewSection']}`}>
            <div className={styles['sectionLabel']}>{t('Preview volume')}</div>
            <div className={styles['sliderRow']}>
              <input
                className={styles['slider']}
                type="range"
                min={0}
                max={100}
                value={playbackVolume * 100}
                onChange={onVolumeChange}
              />
              <div className={styles['value']}>{Math.round(playbackVolume * 100)}%</div>
            </div>
            <Button onClick={onToggleMutedClick}>
              {playbackVolume === 0 ? t('Unmute preview') : t('Mute preview')}
            </Button>
          </div>
        </div>
      )}

      <button
        type="button"
        className={styles['trigger']}
        title={t('Preview volume and track volume')}
        aria-label={t('Preview volume and track volume')}
        onClick={() => setIsOpen((value) => !value)}
      >
        <VolumeIcon size={30} />
      </button>
    </div>
  );
}

/** Reads the volume itself, so changing it draws this and not the whole editor. */
function StoredVolumeControl({ playbackVolume, ...props }: Omit<VolumeControlProps, 'playbackVolume'> & { playbackVolume: ValueStore<number> }) {
  // eslint-disable-next-line react/jsx-props-no-spreading
  return <VolumeControl {...props} playbackVolume={useStoredValue(playbackVolume)} />;
}

export default memo(StoredVolumeControl);
