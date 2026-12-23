import { useCallback, useEffect, useRef } from 'react';

import type { FFprobeStream } from '../../../common/ffprobe';
import createKeyframeStepper from '../keyframeStepper';

/** Stepping between keyframes in the simple editor, which doesn't keep a list of them (keyframeStepper.ts). */
export default function useKeyframeStepper({ enabled, filePath, videoStream, detectedFps, getRelevantTime, commandedTimeRef, seekAbs }: {
  enabled: boolean,
  filePath: string | undefined,
  videoStream: FFprobeStream | undefined,
  detectedFps: number | undefined,
  getRelevantTime: () => number,
  commandedTimeRef: { readonly current: number },
  seekAbs: (time: number) => void,
}) {
  const seekAbsRef = useRef(seekAbs);
  useEffect(() => { seekAbsRef.current = seekAbs; }, [seekAbs]);

  const streamIndex = videoStream?.index;
  const stepperRef = useRef<ReturnType<typeof createKeyframeStepper>>();
  useEffect(() => {
    if (!enabled || filePath == null || streamIndex == null) return undefined;
    const stepper = createKeyframeStepper({
      filePath,
      streamIndex,
      getTime: getRelevantTime,
      getCommandedTime: () => commandedTimeRef.current,
      seek: (time) => seekAbsRef.current(time),
    });
    stepperRef.current = stepper;
    return () => {
      stepper.dispose();
      stepperRef.current = undefined;
    };
  }, [commandedTimeRef, enabled, filePath, getRelevantTime, streamIndex]);

  return useCallback((direction: number) => stepperRef.current?.step(direction, detectedFps ? 1 / detectedFps : 0.1), [detectedFps]);
}
