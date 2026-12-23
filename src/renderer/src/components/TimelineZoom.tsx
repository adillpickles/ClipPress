import { FiZoomIn, FiZoomOut } from 'react-icons/fi';
import useTranslation from '../hooks/useTranslation';

import { withBlur } from '../util';
import { zoomMax } from '../util/constants';
import Select from './Select';
import styles from './TimelineZoom.module.css';

const zoomLevels = Array.from({ length: 13 }, (_unused, power) => 2 ** power);

/** The timeline's zoom: one soft pill of out, in and Fit. Advanced mode also has the zoom itself in it, as a list. */
export default function TimelineZoom({ zoom, setZoom, maxZoom = zoomMax, zoomOutKeys, zoomInKeys, fit, showLevel = false }: {
  zoom: number,
  setZoom: (fn: (z: number) => number) => void,
  /** As far as the "in" button goes. */
  maxZoom?: number | undefined,
  zoomOutKeys?: string | undefined,
  zoomInKeys?: string | undefined,
  /** What Fit does, when it's more than showing the whole recording. */
  fit?: { title: string, tipKeys?: string | undefined, disabled: boolean, onClick: () => void } | undefined,
  showLevel?: boolean | undefined,
}) {
  const { t } = useTranslation();
  const { title, tipKeys, disabled, onClick } = fit ?? { title: t('Fit the whole recording on the timeline'), disabled: zoom <= 1, onClick: () => setZoom(() => 1) };
  const isListed = zoomLevels.includes(zoom);

  return (
    <div className={styles['timelineZoom']} role="group" aria-label={t('Timeline zoom')}>
      <button
        type="button"
        className={styles['zoomButton']}
        onClick={() => setZoom((z) => z / 2)}
        disabled={zoom <= 1}
        title={t('Zoom out on the timeline')}
        data-tip-keys={zoomOutKeys}
        aria-label={t('Zoom out on the timeline')}
      >
        <FiZoomOut aria-hidden />
      </button>
      {showLevel && (
        <Select
          className={styles['zoomLevel']}
          value={isListed ? String(zoom) : ''}
          title={t('Timeline zoom')}
          aria-label={t('Timeline zoom')}
          onChange={withBlur((e) => setZoom(() => parseInt(e.target.value, 10)))}
        >
          {/* Zoomed with the wheel, it's in between: shown, but not one to pick. */}
          {!isListed && <option value="" disabled hidden>{`${zoom}x`}</option>}
          {zoomLevels.map((level) => <option key={level} value={String(level)}>{`${level}x`}</option>)}
        </Select>
      )}
      <button
        type="button"
        className={styles['zoomButton']}
        onClick={() => setZoom((z) => Math.min(z * 2, maxZoom))}
        disabled={zoom >= maxZoom}
        title={t('Zoom in on the timeline')}
        data-tip-keys={zoomInKeys}
        aria-label={t('Zoom in on the timeline')}
      >
        <FiZoomIn aria-hidden />
      </button>
      <button
        type="button"
        className={[styles['zoomButton'], styles['zoomFit']].join(' ')}
        onClick={onClick}
        disabled={disabled}
        title={title}
        data-tip-keys={tipKeys}
      >
        {t('Fit')}
      </button>
    </div>
  );
}
