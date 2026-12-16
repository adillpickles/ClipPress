import type { WheelEventHandler } from 'react';
import { useCallback, useMemo } from 'react';

import normalizeWheel from './normalizeWheel';
import type { MouseBinding } from '../../../common/types';
import { makeMouseGestureFinder } from '../shortcutKeys';

function useTimelineScroll({ wheelSensitivity, mouseBindings, invertTimelineScroll, zoomRel, seekRel, shortStep, seekClosestKeyframe }: {
  wheelSensitivity: number,
  mouseBindings: readonly MouseBinding[],
  invertTimelineScroll?: boolean | undefined,
  zoomRel: (a: number) => void,
  seekRel: (a: number) => void,
  shortStep: (a: number) => void,
  seekClosestKeyframe: (a: number) => void,
}) {
  // Wheel gestures only: the drags the editor reserves don't matter here.
  const findGesture = useMemo(() => makeMouseGestureFinder(mouseBindings, false), [mouseBindings]);

  const onWheel = useCallback<WheelEventHandler<Element>>((wheelEvent) => {
    const { pixelX, pixelY } = normalizeWheel(wheelEvent);
    // console.log({ spinX, spinY, pixelX, pixelY });

    const direction = invertTimelineScroll ? 1 : -1;

    const makeUnit = (v: number) => ((direction * v) > 0 ? 1 : -1);

    const movement = pixelX + pixelY;
    // Only the gesture whose keys are exactly those held: a wheel with keys no gesture has does nothing.
    const gesture = findGesture('Wheel', wheelEvent);
    if (gesture === 'zoom') {
      // Scrolling up zooms in, as in other editors and maps (see also https://github.com/mifi/lossless-cut/issues/2703).
      // Windows and macOS turn a wheel with Shift held sideways, which a zoom with Shift in its keys still follows.
      const zoomBy = wheelEvent.shiftKey && pixelY === 0 ? pixelX : pixelY;
      zoomRel(-zoomBy * wheelSensitivity * 0.4);
      return;
    }
    // No net movement (e.g. the end of a trackpad's momentum): a frame or keyframe step would go backwards by itself
    if (movement === 0) return;
    switch (gesture) {
      case 'frameSeek': {
        shortStep(makeUnit(movement));
        break;
      }
      case 'keyframeSeek': {
        seekClosestKeyframe(makeUnit(movement));
        break;
      }
      case 'seek': {
        seekRel(direction * movement * wheelSensitivity * 0.2);
        break;
      }
      default:
    }
  }, [findGesture, invertTimelineScroll, zoomRel, wheelSensitivity, shortStep, seekClosestKeyframe, seekRel]);

  return onWheel;
}

export default useTimelineScroll;
