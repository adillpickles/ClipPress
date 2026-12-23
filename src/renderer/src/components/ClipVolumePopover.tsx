import { memo, useId, useRef } from 'react';
import { FaUndo } from 'react-icons/fa';
import { FiVolume2, FiVolumeX } from 'react-icons/fi';
import useTranslation from '../hooks/useTranslation';

import AnchoredPopover from './AnchoredPopover';
import Slider from './Slider';
import styles from './ClipVolumePopover.module.css';
import { dbToPercent, formatVolumePercent, getClipPlaysAtPercent, isMutedAudioGain, isNeutralAudioGain, maxClipVolumePercent, percentToDb, snapToFullVolume } from '../util/audioGain';

export interface ClipVolumeChange {
  audioGainDb: number | undefined,
  audioMuted: boolean,
}

/**
 * A clip's own volume: a mute switch that remembers the level, a 0–200% slider and a reset. Opened by
 * right-clicking the clip on the audio track. It changes the export, on top of the track volume (when that isn't
 * 100%, a line says what the clip really plays at).
 */
function ClipVolumePopover({ anchor, title, clipLabel, audioGainDb, audioMuted, trackGainDb, onChange, onClose, fallbackFocus, onMutePart }: {
  anchor: HTMLElement | { x: number, y: number },
  /** Its heading: "Clip volume" unless said (an added sound's, a quiet stretch's). */
  title?: string | undefined,
  clipLabel: string,
  audioGainDb: number | undefined,
  audioMuted: boolean,
  /** The track volume under the clip's (undefined when tracks differ). */
  trackGainDb: number | undefined,
  /** `dragId` while the slider moves: changes with the same id are one undo step. */
  onChange: (volume: ClipVolumeChange, dragId: number | undefined) => void,
  onClose: () => void,
  /** Where focus goes on closing when its opener is gone (the volume badge goes once the clip is back to 100%). */
  fallbackFocus?: (() => HTMLElement | null | undefined) | undefined,
  /** An added sound's: starts marking a part of it to mute (the next drag across it; Alt + drag does it directly). */
  onMutePart?: (() => void) | undefined,
}) {
  const { t } = useTranslation();
  const ticksId = useId();
  const pointerDownRef = useRef(false);
  const sliderRef = useRef<HTMLInputElement>(null);
  // Each press or focus of the slider starts a new undo step.
  const dragIdRef = useRef(0);
  // The level before the slider was dragged down to 0, which un-muting brings back.
  const levelBeforeDragRef = useRef<number | undefined>(undefined);

  const levelPercent = dbToPercent(audioGainDb ?? 0);
  const percent = audioMuted ? 0 : levelPercent;
  const changed = audioMuted || percent !== 100;
  const MuteIcon = audioMuted ? FiVolumeX : FiVolume2;

  // Shown whenever the track isn't at 100%, muted clip or not: the popover is placed once, so it mustn't change height.
  let playsAt: string | undefined;
  if (trackGainDb != null && !isNeutralAudioGain(trackGainDb)) {
    const track = formatVolumePercent(trackGainDb, t('Muted'));
    if (isMutedAudioGain(trackGainDb)) playsAt = t('Silent: the track is muted');
    else if (audioMuted) playsAt = t('Track at {{volume}}', { volume: track });
    else playsAt = t('Plays at {{volume}} (track at {{track}})', { volume: `${getClipPlaysAtPercent(trackGainDb, { audioGainDb })}%`, track });
  }

  const onSlide = (value: number) => {
    // Snap only for the pointer: with the arrow keys, 99 and 101 must stay reachable.
    const snapped = pointerDownRef.current ? snapToFullVolume(value) : value;
    if (snapped <= 0) {
      onChange({ audioGainDb: pointerDownRef.current ? levelBeforeDragRef.current : audioGainDb, audioMuted: true }, dragIdRef.current);
      return;
    }
    onChange({ audioGainDb: snapped === 100 ? undefined : percentToDb(snapped), audioMuted: false }, dragIdRef.current);
  };

  // Mute keeps the level; un-mute brings it back as it was.
  const toggleMuted = () => onChange({ audioGainDb, audioMuted: !audioMuted }, undefined);

  const startInteraction = () => {
    dragIdRef.current += 1;
  };

  return (
    // Opened from the clip's volume badge with the keyboard, focus moves into it (see AnchoredPopover).
    <AnchoredPopover
      anchor={anchor}
      // From a clip card's menu: below the card, with focus in it and back to the card after.
      side={anchor instanceof HTMLElement ? 'below' : 'above'}
      opener={anchor instanceof HTMLElement ? (anchor.querySelector<HTMLElement>('button') ?? undefined) : undefined}
      onClose={onClose}
      label={title ?? t('Clip volume')}
      keyboardFocus
      fallbackFocus={fallbackFocus}
    >
      <div className={styles['heading']}>
        <span className={styles['title']}>{title ?? t('Clip volume')}</span>
        <span className={styles['clipName']}>{clipLabel}</span>
      </div>
      <div className={styles['row']}>
        <button
          type="button"
          className={[styles['muteButton'], ...(audioMuted ? [styles['muteButtonOn']] : [])].join(' ')}
          onClick={toggleMuted}
          aria-pressed={audioMuted}
          title={audioMuted ? t('Unmute clip') : t('Mute clip')}
          aria-label={audioMuted ? t('Unmute clip') : t('Mute clip')}
        >
          <MuteIcon aria-hidden />
        </button>
        <Slider
          ref={sliderRef}
          className={styles['slider']}
          min={0}
          max={maxClipVolumePercent}
          step={1}
          value={percent}
          list={ticksId}
          aria-label={title ?? t('Clip volume')}
          aria-valuetext={audioMuted ? t('Muted') : `${percent}%`}
          onPointerDown={() => {
            startInteraction();
            pointerDownRef.current = true;
            levelBeforeDragRef.current = audioMuted ? undefined : audioGainDb;
          }}
          onPointerUp={() => { pointerDownRef.current = false; }}
          onFocus={startInteraction}
          onChange={(e) => onSlide(Number(e.target.value))}
        />
        <datalist id={ticksId}>
          <option value={100} aria-label="100%" />
        </datalist>
        <span className={styles['value']}>{audioMuted ? t('Muted') : `${percent}%`}</span>
        <button
          type="button"
          className={styles['resetButton']}
          onClick={() => {
            onChange({ audioGainDb: undefined, audioMuted: false }, undefined);
            // The button turns disabled at 100%: keep focus in the popover, on the slider.
            sliderRef.current?.focus({ preventScroll: true });
          }}
          disabled={!changed}
          title={t('Back to 100%')}
          aria-label={t('Back to 100%')}
        >
          <FaUndo size={10} />
        </button>
      </div>
      {playsAt != null && <div className={styles['playsAt']}>{playsAt}</div>}
      {onMutePart != null && (
        <div className={styles['footer']}>
          <button type="button" className={styles['footerButton']} onClick={onMutePart} title={t('Then drag across the part of the sound to mute')}>
            <FiVolumeX aria-hidden />
            {t('Mute a part')}
          </button>
          <span className={styles['footerKeys']} aria-hidden><kbd>Alt</kbd>+<kbd>{t('Drag')}</kbd></span>
        </div>
      )}
    </AnchoredPopover>
  );
}

export default memo(ClipVolumePopover);
