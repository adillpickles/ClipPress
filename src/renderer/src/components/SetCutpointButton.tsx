import type { CSSProperties } from 'react';
import { FaHandPointUp } from 'react-icons/fa';

import SegmentCutpointButton from './SegmentCutpointButton';
import { mirrorTransform } from '../util';
import type { SegmentColorIndex } from '../types';

// constant side because we are mirroring
const SetCutpointButton = ({ currentCutSeg, side, title, tipKeys, onClick, style }: {
  currentCutSeg: SegmentColorIndex | undefined,
  side: 'start' | 'end',
  title?: string,
  tipKeys?: string | undefined,
  onClick?: () => void,
  style?: CSSProperties,
}) => (
  <SegmentCutpointButton currentCutSeg={currentCutSeg} side="end" Icon={FaHandPointUp} onClick={onClick} title={title} tipKeys={tipKeys} style={{ transform: side === 'start' ? mirrorTransform : undefined, ...style }} />
);

export default SetCutpointButton;
