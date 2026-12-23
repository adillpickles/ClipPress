import { memo, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { FiArrowUp, FiCheck, FiFilm, FiFolder, FiUpload } from 'react-icons/fi';
import prettyBytes from 'pretty-bytes';
import useTranslation from '../hooks/useTranslation';

import type { ShelfFile, ShelfItem } from '../shelf';
import { parseShelfOrder, shelfPathKey, shelfThumbnailKey, toggleShelfOrder } from '../shelf';
import type { ShelfThumbnail } from '../shelfThumbnails';
import type { ShelfOrder } from '../../../common/types';
import styles from './Shelf.module.css';

const { basename, extname } = window.require('path');

const dateFormat = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });

/** The thumbnail's box is always the same size, so nothing moves when it arrives; a soft shimmer until then. */
export function ShelfThumb({ thumbnail }: { thumbnail: ShelfThumbnail | undefined }) {
  return (
    <span className={[styles['thumb'], ...(thumbnail === undefined ? [styles['thumbLoading']] : [])].join(' ')}>
      {thumbnail != null && <img src={thumbnail} alt="" draggable={false} />}
      {thumbnail === null && <FiFilm aria-hidden />}
    </span>
  );
}

function ShelfRowInner({ item, state, thumbnail, requestThumbnail, onOpen }: {
  item: ShelfItem,
  state: 'open' | 'next' | undefined,
  thumbnail: ShelfThumbnail | undefined,
  requestThumbnail: (forFile: ShelfFile) => void,
  onOpen: (path: string) => void,
}) {
  const { t } = useTranslation();
  const ref = useRef<HTMLButtonElement>(null);
  const { file, exported } = item;

  // Make the thumbnail once the row scrolls into view.
  useEffect(() => {
    const el = ref.current;
    if (el == null || thumbnail !== undefined) return undefined;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        requestThumbnail(file);
        observer.disconnect();
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [file, requestThumbnail, thumbnail]);

  return (
    <button
      ref={ref}
      type="button"
      className={[styles['row'], ...(state === 'open' ? [styles['rowOpen']] : []), ...(exported ? [styles['rowExported']] : [])].join(' ')}
      onClick={() => onOpen(file.path)}
      disabled={state === 'open'}
      aria-current={state === 'open' ? 'true' : undefined}
      title={file.name}
      data-tip-if-cut=""
    >
      <ShelfThumb thumbnail={thumbnail} />
      <span className={styles['text']}>
        <span className={styles['name']} data-cuttable="">{basename(file.name, extname(file.name))}</span>
        <span className={styles['meta']}>
          {dateFormat.format(file.modifiedAt)} · {prettyBytes(file.size, { maximumFractionDigits: 0 })}
          {/* "Up next" takes the tag's place, so there it stays in words. */}
          {file.edited && !exported && state === 'next' && <span className={styles['edited']}> · {t('Edited')}</span>}
        </span>
      </span>
      {/* A status, not an action, so it isn't worded or drawn like a button. */}
      {state === 'open' && <span className={[styles['tag'], styles['tagCurrent']].join(' ')}>{t('Editing')}</span>}
      {state === 'next' && <span className={[styles['tag'], styles['tagNext']].join(' ')}>{t('Up next')}</span>}
      {/* Saved edits, as Recent marks them on the start screen: easy to spot down the list. */}
      {state == null && file.edited && !exported && <span className={[styles['tag'], styles['tagEdited']].join(' ')} title={t('Your edits to this clip are saved')}>{t('Edited')}</span>}
      {state == null && exported && <span className={styles['done']} title={t('Exported')}><FiCheck aria-label={t('Exported')} /></span>}
    </button>
  );
}
const ShelfRow = memo(ShelfRowInner);

/**
 * The shelf: the videos in the open clip's folder, oldest recording first (or newest first, or by name either
 * way). Clips already exported sink to the bottom; ClipPress's own exports aren't listed.
 */
function Shelf({ folder, queue, currentPath, nextPath, caseInsensitive, order, onOrderChange, onOpen, onChooseFolder, thumbnails, requestThumbnail, autoFocus = false, onExportEdited }: {
  folder: string | undefined,
  queue: ShelfItem[],
  currentPath: string | undefined,
  nextPath: string | undefined,
  caseInsensitive: boolean,
  order: ShelfOrder,
  onOrderChange: (newOrder: ShelfOrder) => void,
  onOpen: (path: string) => void,
  onChooseFolder: () => void,
  /** Exports every clip here with edits not yet exported, with the export options chosen once (Beta 7). */
  onExportEdited?: ((paths: string[]) => void) | undefined,
  thumbnails: ReadonlyMap<string, ShelfThumbnail>,
  requestThumbnail: (forFile: ShelfFile) => void,
  /** Move focus to the first clip that can be opened (opened from the keyboard or a click). */
  autoFocus?: boolean,
}) {
  const { t } = useTranslation();
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!autoFocus) return;
    const root = rootRef.current;
    const target = root?.querySelector<HTMLButtonElement>(`.${styles['row']}:not(:disabled)`) ?? root?.querySelector<HTMLButtonElement>('button');
    target?.focus();
  }, [autoFocus]);
  const currentKey = currentPath != null ? shelfPathKey(currentPath, caseInsensitive) : undefined;
  const nextKey = nextPath != null ? shelfPathKey(nextPath, caseInsensitive) : undefined;
  const remaining = queue.filter((item) => !item.exported).length;
  // Clips with edits that haven't been exported yet: two or more can go in one go.
  const editedPaths = useMemo(() => queue.filter((item) => item.file.edited && !item.exported).map((item) => item.file.path), [queue]);
  const { by, reversed } = parseShelfOrder(order);
  const hasOrder = queue.length > 0;

  // The highlight behind the chosen order slides across to the other (measured: the two differ in width). Placed
  // straight on the element; it slides only from the second placement on, so it doesn't fly in when the shelf opens.
  const orderRef = useRef<HTMLDivElement>(null);
  const thumbRef = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const on = orderRef.current?.querySelector<HTMLElement>('[aria-checked="true"]');
    const thumb = thumbRef.current;
    if (on == null || thumb == null) return;
    if (thumb.style.width !== '') thumb.classList.add(styles['orderThumbAnimate']!);
    thumb.style.width = `${on.offsetWidth}px`;
    thumb.style.transform = `translateX(${on.offsetLeft}px)`;
  }, [by, reversed, hasOrder, t]);

  return (
    <div ref={rootRef} className={styles['shelf']}>
      <div className={styles['header']}>
        <button type="button" className={styles['folder']} onClick={onChooseFolder} title={folder ?? t('Choose a folder')}>
          <FiFolder aria-hidden />
          <span className={styles['folderName']}>{folder != null ? basename(folder) || folder : t('Choose a folder')}</span>
        </button>
        {hasOrder && (
          <div ref={orderRef} className={styles['order']} role="radiogroup" aria-label={t('Order')}>
            <span ref={thumbRef} aria-hidden className={styles['orderThumb']} />
            {(['date', 'name'] as const).map((value) => {
              const on = by === value;
              // The one that's on says which way round it is, and that clicking it again turns it round.
              let ariaLabel: string | undefined;
              let title = value === 'date' ? t('Oldest recording first') : t('By name');
              if (on && value === 'date') {
                ariaLabel = reversed ? t('Date, newest first') : t('Date, oldest first');
                title = reversed ? t('Newest first. Click again for oldest first.') : t('Oldest first. Click again for newest first.');
              } else if (on) {
                ariaLabel = reversed ? t('Name, Z to A') : t('Name, A to Z');
                title = reversed ? t('Z to A. Click again for A to Z.') : t('A to Z. Click again for Z to A.');
              }
              return (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  aria-label={ariaLabel}
                  className={[styles['orderOption'], ...(on ? [styles['orderOptionOn']] : [])].join(' ')}
                  onClick={() => onOrderChange(toggleShelfOrder(order, value))}
                  title={title}
                >
                  {value === 'date' ? t('Date') : t('Name')}
                  {on && <FiArrowUp aria-hidden className={[styles['orderArrow'], ...(reversed ? [styles['orderArrowDown']] : [])].join(' ')} />}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {folder != null && queue.length > 0 && (
        <div className={styles['summaryRow']}>
          <div className={styles['summary']}>{t('{{count}} clips to go', { count: remaining })}</div>
          {onExportEdited != null && editedPaths.length >= 2 && (
            <button type="button" className={styles['exportEdited']} onClick={() => onExportEdited(editedPaths)} title={t('Export every edited clip here, with the same settings')}>
              <FiUpload aria-hidden />
              {t('Export {{count}} edited', { count: editedPaths.length })}
            </button>
          )}
        </div>
      )}

      {queue.length > 0 ? (
        <div className={styles['list']}>
          {queue.map((item) => {
            const key = shelfPathKey(item.file.path, caseInsensitive);
            const state = key === currentKey ? 'open' : (key === nextKey ? 'next' : undefined);
            return (
              <ShelfRow
                key={item.file.path}
                item={item}
                state={state}
                thumbnail={thumbnails.get(shelfThumbnailKey(item.file))}
                requestThumbnail={requestThumbnail}
                onOpen={onOpen}
              />
            );
          })}
        </div>
      ) : (
        <div className={styles['empty']}>
          {folder != null ? t('No videos in this folder') : t('Open a clip or choose a folder to see its videos here.')}
        </div>
      )}
    </div>
  );
}

/** The welcome screen's way back in: the next clip from the shelf, one click away. */
function ShelfUpNextInner({ file, thumbnail, requestThumbnail, onOpen }: {
  file: ShelfFile,
  thumbnail: ShelfThumbnail | undefined,
  requestThumbnail: (forFile: ShelfFile) => void,
  onOpen: (path: string) => void,
}) {
  const { t } = useTranslation();
  useEffect(() => {
    if (thumbnail === undefined) requestThumbnail(file);
  }, [file, requestThumbnail, thumbnail]);
  return (
    <button type="button" className={styles['upNext']} onClick={() => onOpen(file.path)} title={file.name} data-tip-if-cut="">
      <ShelfThumb thumbnail={thumbnail} />
      <span className={styles['text']}>
        <span className={styles['upNextLabel']}>{t('Up next')}</span>
        <span className={styles['name']} data-cuttable="">{basename(file.name, extname(file.name))}</span>
      </span>
      <span className={styles['upNextOpen']}>{t('Open')}</span>
    </button>
  );
}
export const ShelfUpNext = memo(ShelfUpNextInner);

export default memo(Shelf);
