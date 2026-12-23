import { memo, useMemo } from 'react';
import { FiFolder, FiX } from 'react-icons/fi';
import useTranslation from '../hooks/useTranslation';

import type { RecorderFolder } from '../clipsFolder';
import type { ShelfFile } from '../shelf';
import type { ThumbnailStore } from '../hooks/useThumbnailStore';
import formatRelativeTime from '../util/relativeTime';
import Button from './Button';
import { ShelfThumb } from './Shelf';
import recentStyles from './RecentFiles.module.css';
import styles from './ClipsFolderList.module.css';

const { basename, dirname, extname, relative } = window.require('path');

function ClipRow({ clip, folder, thumbnails, onOpen, formatRelative }: {
  clip: ShelfFile,
  folder: string,
  thumbnails: ThumbnailStore,
  onOpen: (path: string) => void,
  formatRelative: (ms: number) => string,
}) {
  // The game's folder, where the recorder keeps one per game (NVIDIA): "Valorant".
  const subfolder = relative(folder, dirname(clip.path));
  return (
    <li className={recentStyles['item']}>
      {/* No remove button on these rows, so no room kept for one on the right. */}
      <button type="button" className={recentStyles['open']} style={{ paddingRight: '.8rem' }} onClick={() => onOpen(clip.path)} title={clip.path} data-tip-if-cut="">
        <ShelfThumb file={clip} thumbnails={thumbnails} />
        <span className={recentStyles['text']}>
          <span className={recentStyles['name']} data-cuttable="">{basename(clip.name, extname(clip.name))}</span>
          {subfolder !== '' && <span className={recentStyles['meta']} data-cuttable="">{subfolder}</span>}
        </span>
        <span className={recentStyles['side']}>
          <span className={recentStyles['when']}>{formatRelative(clip.modifiedAt)}</span>
        </span>
      </button>
    </li>
  );
}

/**
 * The start screen's "Your clips": the newest clips in the clips folder (Settings > General), one click to open.
 * With no folder linked, it offers the one a recorder on this PC saves to, once, until it's taken or turned down.
 */
function ClipsFolderList({ folder, clips, thumbnails, onOpen, offer, onTakeOffer, onDismissOffer }: {
  folder: string | undefined,
  clips: ShelfFile[] | undefined,
  thumbnails: ThumbnailStore,
  onOpen: (path: string) => void,
  offer: RecorderFolder | undefined,
  onTakeOffer: () => void,
  onDismissOffer: () => void,
}) {
  const { t, i18n } = useTranslation();
  const formatRelative = useMemo(() => {
    const format = new Intl.RelativeTimeFormat(i18n.language, { numeric: 'auto' });
    const justNow = t('Just now');
    return (ms: number) => formatRelativeTime(ms, Date.now(), format, justNow);
  }, [i18n.language, t]);

  if (folder == null) {
    if (offer == null) return null;
    return (
      <section className={recentStyles['recent']} aria-label={t('Your clips')}>
        <div className={styles['offer']}>
          <FiFolder aria-hidden className={recentStyles['icon']} />
          <span className={recentStyles['text']}>
            <span className={recentStyles['name']}>{t('Show your {{recorder}} clips here?', { recorder: offer.recorder })}</span>
            <span className={recentStyles['meta']}>{offer.path}</span>
          </span>
          <Button size="sm" onClick={onTakeOffer}>{t('Show them')}</Button>
          <button type="button" className={styles['dismiss']} onClick={onDismissOffer} title={t('Not now')} aria-label={t('Not now')}>
            <FiX aria-hidden />
          </button>
        </div>
      </section>
    );
  }

  if (clips == null || clips.length === 0) return null;
  return (
    <section className={recentStyles['recent']} aria-label={t('Your clips')}>
      <div className={recentStyles['header']}>
        <span className={recentStyles['title']}>{t('Your clips')}</span>
      </div>
      <ul className={recentStyles['list']}>
        {clips.map((clip) => (
          <ClipRow key={clip.path} clip={clip} folder={folder} thumbnails={thumbnails} onOpen={onOpen} formatRelative={formatRelative} />
        ))}
      </ul>
    </section>
  );
}

export default memo(ClipsFolderList);
