import { memo } from 'react';
import { motion } from 'motion/react';
import { FaSave } from 'react-icons/fa';

import { saveColor } from './colors';
import useUserSettings from './hooks/useUserSettings';
import type { FilmTile } from './filmstrip';
import { ClipFilm } from './TimelineSeg';
import clipStyles from './TimelineSeg.module.css';


/** Cutting the segments away: a part between them, which is what's kept. */
function BetweenSegments({ left: leftPercent, width, number, filmTiles, filmLoading, lanePx, instant }: {
  left: number,
  width: number,
  /** Its number in the panel. */
  number: number,
  filmTiles: readonly FilmTile[],
  filmLoading: boolean,
  lanePx: number,
  /** Skip the spring while the timeline is being retimed live. */
  instant: boolean,
}) {
  const left = `${leftPercent}%`;

  const { simpleMode, effectiveExportMode, prefersReducedMotion, springAnimation } = useUserSettings();

  if (!simpleMode) {
    // Chapters keep everything, so no part stands out.
    if (effectiveExportMode === 'segments_to_chapters') return null;
    return (
      <div className={[clipStyles['clip'], clipStyles['kept']].join(' ')} style={{ left, width: `${width}%` }} aria-hidden>
        <ClipFilm tiles={filmTiles} loading={filmLoading} leftPercent={leftPercent} rightPercent={leftPercent + width} lanePx={lanePx} />
        <div className={clipStyles['tint']} />
        <span className={[clipStyles['pill'], clipStyles['pillBare'], ...(number <= 9 ? [clipStyles['oneDigit']] : [])].join(' ')}>
          <span className={clipStyles['num']}>{number}</span>
        </span>
      </div>
    );
  }

  return (
    <motion.div
      style={{
        position: 'absolute',
        top: 0,
        bottom: 0,
        display: 'flex',
        alignItems: 'center',
        pointerEvents: 'none',
      }}
      initial={{
        left,
        width: '0%',
      }}
      animate={{
        left,
        width: `${width}%`,
      }}
      layout={!prefersReducedMotion && !instant}
      transition={instant ? { duration: 0 } : springAnimation}
    >
      <div style={{ flexGrow: 1, borderBottom: '1px dashed var(--gray-10)', marginLeft: 5, marginRight: 5 }} />
      {/* https://github.com/mifi/lossless-cut/issues/2157 */}
      {effectiveExportMode !== 'segments_to_chapters' && (
        <>
          <FaSave style={{ color: saveColor }} />
          <div style={{ flexGrow: 1, borderBottom: '1px dashed var(--gray-10)', marginLeft: 5, marginRight: 5 }} />
        </>
      )}
    </motion.div>
  );
}

export default memo(BetweenSegments);
