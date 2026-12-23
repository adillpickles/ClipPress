import { useCallback, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { abortFfmpegs } from '../ffmpeg';
import type { ExportPhase } from '../exportTitleLines';


export interface WorkingState {
  text: string,
  detailText?: string | undefined,
  abortController?: AbortController | undefined,
  /**
   * Everyday work that's usually over in a moment (opening a clip): nothing shows unless it takes a while, then a
   * small card that leaves the app as it is underneath.
   */
  quiet?: boolean | undefined,
  /** An export in the simple editor: the card's title is a playful line for this phase rather than `text`. */
  phase?: ExportPhase | undefined,
}

export default function useLoading() {
  const { t } = useTranslation();

  const [working, setWorkingState] = useState<WorkingState | undefined>();

  // Store "working" in a ref so we can avoid race conditions
  const workingRef = useRef(!!working);

  const setWorking = useCallback((valOrBool?: WorkingState | true | undefined) => {
    workingRef.current = !!valOrBool;
    const val = valOrBool === true ? { text: t('Loading') } : valOrBool;
    setWorkingState(val);
  }, [t]);

  const abortController = working?.abortController;
  const abortWorking = useCallback(() => {
    console.log('User clicked abort');
    // Work with a controller hands its signal to every FFmpeg it starts, so nothing else stops with it (a filmstrip
    // being made). Work without one: every FFmpeg.
    if (abortController != null) abortController.abort();
    else abortFfmpegs();
  }, [abortController]);

  return {
    working,
    workingRef,
    setWorking,
    abortWorking,
  };
}

export type SetWorking = ReturnType<typeof useLoading>['setWorking'];
