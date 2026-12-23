import type { CSSProperties, ClipboardEvent, FormEvent } from 'react';
import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { LuArrowLeftToLine, LuArrowRightToLine, LuMapPin } from 'react-icons/lu';
import invariant from 'tiny-invariant';
import useTranslation from '../hooks/useTranslation';

import { useSegColors } from '../contexts';
import { getSegColorVars } from '../colors';
import mainApi from '../mainApi';
import type { FormatTimecode, ParseTimecode, StateSegment } from '../types';
import { isExactDurationMatch } from '../util/duration';
import IconButton from './IconButton';
import styles from './CutTimeField.module.css';

const jumpToStartIcon = <LuArrowLeftToLine aria-hidden />;
const jumpToEndIcon = <LuArrowRightToLine aria-hidden />;
const setTimeIcon = <LuMapPin aria-hidden />;

/**
 * Where the current segment starts or ends, as one control: its time to type in (or paste, or right-click to paste), with
 * a button that goes there and one that sets it to the playhead. Tinted with the segment's own colour.
 */
function CutTimeField({ side, disabled, cutTime, setCutTime, startTimeOffset, seekAbs, currentCutSeg, formatTimecode, parseTimecode, onJump, jumpKeys, onSet, setKeys }: {
  side: 'start' | 'end',
  disabled: boolean,
  cutTime: number | undefined,
  setCutTime: (type: 'start' | 'end', v: number | undefined) => void,
  startTimeOffset: number,
  seekAbs: (a: number) => void,
  currentCutSeg: StateSegment | undefined,
  formatTimecode: FormatTimecode,
  parseTimecode: ParseTimecode,
  onJump: () => void,
  jumpKeys: string | undefined,
  onSet: () => void,
  setKeys: string | undefined,
}) {
  const { t } = useTranslation();
  const { getSegColor } = useSegColors();
  const isStart = side === 'start';

  const [cutTimeManual, setCutTimeManual] = useState<string>();
  const [error, setError] = useState<boolean>(false);

  // Clear manual overrides if upstream cut time has changed
  useEffect(() => {
    // todo
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setCutTimeManual(undefined);
    setError(false);
  }, [setCutTimeManual, currentCutSeg?.start, currentCutSeg?.end]);

  const colorVars = useMemo(() => (currentCutSeg != null ? getSegColorVars(getSegColor(currentCutSeg)) : undefined), [currentCutSeg, getSegColor]);

  const setTime = useCallback(
    (timeWithOffset: number | undefined) => {
      // Note: If we get an error from setCutTime, remain in the editing state (cutTimeManual)
      // https://github.com/mifi/lossless-cut/issues/988

      if (timeWithOffset == null) {
        // clear time
        invariant(!isStart);
        setCutTime('end', undefined);
        setCutTimeManual(undefined);
        setError(false);
        return;
      }

      const timeWithoutOffset = Math.max(timeWithOffset - startTimeOffset, 0);
      setCutTime(isStart ? 'start' : 'end', timeWithoutOffset);
      seekAbs(timeWithoutOffset);
      setCutTimeManual(undefined);
      setError(false);
    },
    [isStart, seekAbs, setCutTime, startTimeOffset],
  );

  const isEmptyEndTime = useCallback(
    (v: string | undefined) => !isStart && v?.trim() === '',
    [isStart],
  );

  const handleSubmit = useCallback(
    (e: FormEvent<HTMLFormElement>) => {
      e.preventDefault();

      try {
        if (isEmptyEndTime(cutTimeManual)) {
          setTime(undefined); // clear time
          return;
        }

        // Don't proceed if not a valid time value
        const timeWithOffset = cutTimeManual != null ? parseTimecode(cutTimeManual) : undefined;
        if (timeWithOffset === undefined) return;

        setTime(timeWithOffset);
      } catch (err) {
        console.warn('Cannot submit cut time', err);
      }
    },
    [cutTimeManual, isEmptyEndTime, parseTimecode, setTime],
  );

  const parseAndSetCutTime = useCallback(
    (text: string) => {
      if (isEmptyEndTime(text)) {
        setTime(undefined); // clear time
        return;
      }

      // Don't proceed if not a valid time value
      const timeWithOffset = parseTimecode(text);
      if (timeWithOffset === undefined) return;

      setTime(timeWithOffset);
    },
    [isEmptyEndTime, parseTimecode, setTime],
  );

  const handleCutTimeInput = useCallback(
    (text: string) => {
      try {
        if (isExactDurationMatch(text) || isEmptyEndTime(text)) {
          parseAndSetCutTime(text);
          return;
        }
      } catch (err) {
        console.warn(err);
        setError(true);
      }

      // else or if error, just set manual value, to make sure it doesn't jump to end https://github.com/mifi/lossless-cut/issues/988#issuecomment-3475870072
      setCutTimeManual(text);
    },
    [isEmptyEndTime, parseAndSetCutTime],
  );

  const handleInputBlur = useCallback(() => {
    setCutTimeManual(undefined);
    setError(false);
  }, []);

  const handleCutTimePaste = useCallback(
    (e: ClipboardEvent<HTMLInputElement>) => {
      e.preventDefault();

      try {
        const clipboardData = e.clipboardData.getData('Text');
        setCutTimeManual(clipboardData);
        parseAndSetCutTime(clipboardData);
        setError(false);
      } catch (err) {
        console.warn(err);
        setError(true);
      }
    },
    [parseAndSetCutTime],
  );

  const handleContextMenu = useCallback(async () => {
    const text = await mainApi.readClipboardText();
    if (text) {
      try {
        setCutTimeManual(text);
        parseAndSetCutTime(text);
        setError(false);
      } catch (err) {
        console.warn(err);
        setError(true);
      }
    }
  }, [parseAndSetCutTime]);

  let shownValue = cutTimeManual;
  // The start of the recording stands for no end: see https://github.com/mifi/lossless-cut/issues/2590
  if (shownValue == null) shownValue = formatTimecode({ seconds: cutTime == null ? 0 : cutTime + startTimeOffset });

  // The same each time, so trimming redraws the time and not the buttons beside it.
  const handleJump = useCallback(() => onJump(), [onJump]);
  const handleSet = useCallback(() => onSet(), [onSet]);
  const jumpButton = (
    <IconButton small title={isStart ? t("Jump to current segment's start time") : t("Jump to current segment's end time")} tipKeys={jumpKeys} onClick={handleJump}>
      {isStart ? jumpToStartIcon : jumpToEndIcon}
    </IconButton>
  );
  const setButton = (
    <IconButton small title={isStart ? t('Start current segment at current time') : t('End current segment at current time')} tipKeys={setKeys} onClick={handleSet}>
      {setTimeIcon}
    </IconButton>
  );
  const inputTitle = isStart ? t("Manually input current segment's start time") : t("Manually input current segment's end time");

  return (
    <form onSubmit={handleSubmit} className={styles['field']} style={colorVars as CSSProperties | undefined}>
      {isStart && jumpButton}
      {isStart && setButton}
      <input
        disabled={disabled}
        className={[styles['time'], ...(cutTimeManual != null ? [styles['typed']] : []), ...(error ? [styles['error']] : [])].join(' ')}
        type="text"
        title={inputTitle}
        aria-label={inputTitle}
        aria-invalid={error || undefined}
        onChange={(e) => handleCutTimeInput(e.target.value)}
        onPaste={handleCutTimePaste}
        onBlur={handleInputBlur}
        onContextMenu={handleContextMenu}
        value={shownValue}
      />
      {!isStart && setButton}
      {!isStart && jumpButton}
    </form>
  );
}

export default memo(CutTimeField);
