import { useCallback, useEffect, useRef, useState } from 'react';
import type { DragEvent, MouseEvent, ReactNode, SyntheticEvent } from 'react';
import { Trans } from 'react-i18next';
import { FaDiscord } from 'react-icons/fa';
import { FiAlertTriangle, FiCheck, FiChevronDown, FiChevronRight, FiCopy, FiFilm, FiFolder } from 'react-icons/fi';
import useTranslation from '../hooks/useTranslation';

import mainApi from '../mainApi';
import { getDuration, readExportedFile } from '../ffmpeg';
import { readFileSize, showItemInFolder } from '../util';
import { runSelfFileDrag } from '../selfFileDrag';
import { formatClipLength } from '../util/clockTime';
import { bytesPerMb } from '../sizeLimitedPlanner';
import useUserSettings from '../hooks/useUserSettings';
import { DialogButton } from './Button';
import renderKeys from './renderKeys';
import styles from './ExportResult.module.css';

/** The file name to show, without the folder it landed in. */
export function getResultFileName(filePath: string) {
  return filePath.split(/[/\\]/).pop() ?? filePath;
}

interface FileFacts {
  /** A blob URL, or null when none could be made. */
  thumbnail?: string | null | undefined,
  size?: number | undefined,
  duration?: number | undefined,
}

/** Each exported file's picture, length and (where the export didn't say) size, read once the dialog shows them. */
function useFileFacts(paths: readonly string[], sizes: ReadonlyMap<string, number> | undefined) {
  const [facts, setFacts] = useState<Record<string, FileFacts>>(() => Object.fromEntries(paths.map((path) => [path, { size: sizes?.get(path) }])));
  const sizesRef = useRef(sizes);
  const key = paths.join('\n');
  useEffect(() => {
    const abort = new AbortController();
    const urls: string[] = [];
    const update = (path: string, value: FileFacts) => {
      if (!abort.signal.aborted) setFacts((previous) => ({ ...previous, [path]: { ...previous[path], ...value } }));
    };
    const read = async (path: string) => {
      if (sizesRef.current?.get(path) == null) readFileSize(path).then((size) => update(path, { size })).catch((err) => console.warn('Unable to read exported file size', err));
      let known: number | undefined;
      try {
        const { thumbnail, duration } = await readExportedFile(path, abort.signal);
        if (thumbnail != null) {
          if (abort.signal.aborted) URL.revokeObjectURL(thumbnail);
          else urls.push(thumbnail);
        }
        known = duration;
        update(path, { thumbnail: thumbnail ?? null, ...(duration != null && { duration }) });
      } catch (err) {
        if (abort.signal.aborted) return;
        console.warn('Unable to make a thumbnail of the exported file', err);
        update(path, { thumbnail: null });
      }
      if (known != null || abort.signal.aborted) return;
      await getDuration(path).then((duration: number | undefined) => update(path, { duration })).catch((err: unknown) => console.warn('Unable to read exported file length', err));
    };
    // A few at a time: a list of clips shouldn't start an FFmpeg for each at once. The first ones start right here, not
    // through p-map, which starts them a moment later: that's after the page has drawn the card, half a second on.
    const waiting = key.split('\n').filter(Boolean);
    const readNext = async () => {
      const path = waiting.shift();
      if (path == null || abort.signal.aborted) return;
      await read(path);
      await readNext();
    };
    for (let i = 0; i < 3; i += 1) readNext();
    return () => {
      abort.abort();
      urls.forEach((url) => URL.revokeObjectURL(url));
    };
  }, [key]);
  return facts;
}

/** In the MB the size limits use (1024 × 1024 bytes), so a file made to fit 8 MB never reads as more. */
function formatSize(bytes: number) {
  const mb = bytes / bytesPerMb;
  if (mb >= 1024) return `${(mb / 1024).toFixed(1)} GB`;
  if (mb >= 100) return `${Math.round(mb)} MB`;
  if (mb >= 1) return `${mb.toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** "7.9 MB · 12.6 s" */
function formatFacts({ size, duration }: FileFacts) {
  return [size != null ? formatSize(size) : undefined, duration != null ? formatClipLength(duration) : undefined].filter(Boolean).join(' · ');
}

/** A small copy of a thumbnail, the picture under the pointer while the file is dragged out. */
function makeDragIcon(img: HTMLImageElement) {
  const canvas = document.createElement('canvas');
  canvas.width = 120;
  canvas.height = Math.max(1, Math.round((120 * img.naturalHeight) / Math.max(1, img.naturalWidth)));
  canvas.getContext('2d')?.drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/png');
}

/**
 * A picture of an exported file: hovering shows it can be copied, a click copies the video file itself (to paste into
 * a chat or a folder), its copy icon turning into a check mark for a moment, and it can be dragged out of the window.
 */
function FileCard({ path, thumbnail, copied, onCopy, onCut, canCutOriginal = false, small = false }: {
  path: string,
  thumbnail: string | null | undefined,
  copied: boolean,
  onCopy: (() => void) | undefined,
  /** Cut, from the copy icon's menu: only on the big card. */
  onCut?: (() => void) | undefined,
  /** "Cut the original too" applies: the recording it came from is known. */
  canCutOriginal?: boolean,
  small?: boolean,
}) {
  const { t } = useTranslation();
  const { cutRecyclesOriginal, setCutRecyclesOriginal } = useUserSettings();
  const [menuOpen, setMenuOpen] = useState(false);
  const closeTimer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(closeTimer.current), []);
  // Pointing at the copy icon opens Copy / Cut; the menu stays while the pointer is on the icon or on it.
  const keepMenu = () => { clearTimeout(closeTimer.current); setMenuOpen(true); };
  const leaveMenu = () => { clearTimeout(closeTimer.current); closeTimer.current = setTimeout(() => setMenuOpen(false), 250); };
  const choose = (action: (() => void) | undefined) => { setMenuOpen(false); action?.(); };
  const dragIconRef = useRef<string>();
  const name = getResultFileName(path);
  const onDragStart = (e: DragEvent) => {
    e.preventDefault();
    runSelfFileDrag(() => mainApi.startFileDrag([path], dragIconRef.current)).catch((err: unknown) => console.warn('Unable to drag the exported file', err));
  };
  const onLoad = (e: SyntheticEvent<HTMLImageElement>) => { dragIconRef.current = makeDragIcon(e.currentTarget); };
  const card = (
    <button
      type="button"
      className={[styles['thumb'], ...(small ? [styles['thumbSmall']] : []), ...(copied ? [styles['thumbCopied']] : [])].join(' ')}
      onClick={onCopy}
      disabled={onCopy == null}
      draggable
      onDragStart={onDragStart}
      title={onCopy != null ? t('Copy the video') : undefined}
      data-tip-keys={onCopy != null && !small ? 'ControlLeft+KeyC' : undefined}
      aria-label={onCopy != null ? t('Copy {{file}}', { file: name }) : name}
    >
      {thumbnail != null ? <img src={thumbnail} alt="" draggable={false} onLoad={onLoad} /> : <FiFilm aria-hidden className={styles['placeholder']} />}
      {/* Both icons are there, so one turns into the other (and the check stays while the badge fades out). */}
      {onCopy != null && (
        <span className={styles['copyBadge']} aria-hidden>
          <FiCopy className={styles['copyIcon']} />
          <FiCheck className={styles['checkIcon']} />
        </span>
      )}
    </button>
  );
  if (onCopy == null || onCut == null) return card;
  return (
    <div className={[styles['thumbWrap'], ...(copied ? [styles['thumbWrapCopied']] : [])].join(' ')}>
      {card}
      {/* Over the picture's copy icon, its own target: a click copies like the picture, pointing at it opens the menu. */}
      <button
        type="button"
        className={styles['copyTarget']}
        onClick={() => choose(onCopy)}
        onPointerEnter={keepMenu}
        onPointerLeave={leaveMenu}
        onFocus={keepMenu}
        onBlur={leaveMenu}
        aria-label={t('Copy or cut {{file}}', { file: name })}
        aria-haspopup="menu"
        aria-expanded={menuOpen}
      />
      {menuOpen && (
        <div className={styles['copyMenu']} role="menu" onPointerEnter={keepMenu} onPointerLeave={leaveMenu} onFocus={keepMenu} onBlur={leaveMenu}>
          <button type="button" role="menuitem" className={styles['copyMenuItem']} onClick={() => choose(onCopy)}>
            <span>{t('Copy')}</span>
            <span className={styles['copyMenuKeys']}>{renderKeys(['ControlLeft', 'KeyC'])}</span>
          </button>
          <button type="button" role="menuitem" className={styles['copyMenuItem']} onClick={() => choose(onCut)}>
            <span>{t('Cut')}</span>
            <span className={styles['copyMenuKeys']}>{renderKeys(['ControlLeft', 'KeyX'])}</span>
          </button>
          {canCutOriginal && (
            <>
              <div className={styles['copyMenuLine']} />
              <button
                type="button"
                role="menuitemcheckbox"
                aria-checked={cutRecyclesOriginal}
                className={[styles['copyMenuItem'], styles['copyMenuCheck']].join(' ')}
                onClick={() => setCutRecyclesOriginal(!cutRecyclesOriginal)}
              >
                <span className={styles['copyMenuBox']} aria-hidden>{cutRecyclesOriginal && <FiCheck />}</span>
                <span>{t('Cut the original too')}</span>
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}

/** The file's name: a click shows it in its folder, which the small folder after it says. */
function FileName({ path }: { path: string }) {
  const { t } = useTranslation();
  return (
    <button type="button" className={styles['name']} onClick={() => showItemInFolder(path)} title={t('Show in folder')}>
      <span className={styles['nameText']}>{getResultFileName(path)}</span>
      <FiFolder aria-hidden className={styles['nameIcon']} />
    </button>
  );
}

/**
 * A copy's outcome: its files (as one key); whether it was the copy after exporting (`auto`), which only shows in a
 * few words, or a click (or Ctrl+C), which ticks the pictures it took; and for one sent to Discord, what to say then.
 */
interface Outcome {
  key: string,
  auto: boolean,
  ok: boolean,
  /** "Press Ctrl+V in a chat" once Discord has come, or only "Copied to clipboard" when it didn't. */
  words?: 'paste' | 'copied' | undefined,
}

/** How long a copy's outcome shows: its words, and a click's tick (always the time of a plain copy). */
const copiedShowMs = 1600;
const autoCopiedShowMs = 2200;
const copyFailedShowMs = 3500;
// Long enough to read while a Discord that wasn't running starts up.
const pasteShowMs = 6000;

function getShowMs({ auto, ok, words }: Outcome) {
  if (!ok) return copyFailedShowMs;
  if (words === 'paste') return pasteShowMs;
  return auto || words === 'copied' ? autoCopiedShowMs : copiedShowMs;
}

/** Whether the Discord app is installed, asked once a session (main looks up what opens discord:// links). */
let hasDiscordApp: boolean | undefined;
let askingDiscordApp: Promise<boolean> | undefined;

function useHasDiscordApp() {
  const [has, setHas] = useState(hasDiscordApp ?? false);
  useEffect(() => {
    if (hasDiscordApp != null) return undefined;
    let mounted = true;
    askingDiscordApp ??= mainApi.hasDiscordApp().then((answer) => {
      hasDiscordApp = answer;
      return answer;
    }, () => {
      askingDiscordApp = undefined;
      return false;
    });
    askingDiscordApp.then((answer) => { if (mounted) setHas(answer); });
    return () => { mounted = false; };
  }, []);
  return has;
}

/** Ctrl+V as key caps, for a sentence. */
function PasteKeys() {
  return <span className={styles['statusKeys']}>{renderKeys(['ControlLeft', 'KeyV'])}</span>;
}

/**
 * The body of the dialog after an export: the exported video as a picture with its name, size and length; a click on
 * it copies the video file, and it can be dragged out. Real problems show plainly; everything else is under Details.
 */
export default function ExportResult({ files, sizes, copyFiles, warnings, highlight, details, autoCopied, actions, originalPath }: {
  /** Every file the export made, the merged one last. Empty when nothing was written. */
  files: string[],
  /** Their sizes in bytes, where the export knows them. */
  sizes?: ReadonlyMap<string, number> | undefined,
  /** What a click on the main picture or Ctrl+C copies: the merged file when there is one, else every file. */
  copyFiles: string[],
  warnings: string[],
  /** Something to see without opening Details (e.g. the original went to the Recycle Bin). */
  highlight?: ReactNode,
  details?: ReactNode,
  /** Settings > Export's copy after exporting, already running: the user asked for it, so it only shows in a few words. */
  autoCopied?: Promise<boolean> | undefined,
  /** The dialog's buttons, bottom right, with Details tucked away at the left of the same row. */
  actions: ReactNode,
  /** The recording the export came from, for "Cut the original too". */
  originalPath?: string | undefined,
}) {
  const { t } = useTranslation();
  const { cutRecyclesOriginal } = useUserSettings();
  const facts = useFileFacts(files, sizes);
  const [canCopy, setCanCopy] = useState(false);
  // The last copy's outcome, for a moment, and the pictures a click's copy ticked (the files, as one key), each for its
  // own time: Discord's words stay longer than a tick.
  const [outcome, setOutcome] = useState<Outcome & { id: number }>();
  const outcomeTimer = useRef<ReturnType<typeof setTimeout>>();
  const [ticked, setTicked] = useState<string>();
  const tickTimer = useRef<ReturnType<typeof setTimeout>>();
  const [detailsOpen, setDetailsOpen] = useState(false);
  const hasDiscord = useHasDiscordApp();

  useEffect(() => {
    mainApi.canCopyFiles().then(setCanCopy, () => setCanCopy(false));
  }, []);
  useEffect(() => () => {
    clearTimeout(outcomeTimer.current);
    clearTimeout(tickTimer.current);
  }, []);

  // Only the words: the tick stays as it is.
  const sayOutcome = useCallback((next: Outcome) => {
    setOutcome({ ...next, id: Date.now() });
    clearTimeout(outcomeTimer.current);
    outcomeTimer.current = setTimeout(() => setOutcome(undefined), getShowMs(next));
  }, []);

  const setOutcomeFor = useCallback((next: Outcome) => {
    sayOutcome(next);
    setTicked(next.ok && !next.auto ? next.key : undefined);
    clearTimeout(tickTimer.current);
    tickTimer.current = setTimeout(() => setTicked(undefined), copiedShowMs);
  }, [sayOutcome]);

  const showOutcome = useCallback((key: string, auto: boolean, copying: Promise<boolean>) => {
    copying.then((ok) => setOutcomeFor({ key, auto, ok }));
  }, [setOutcomeFor]);

  // A click or Ctrl+C shows its check at once; a copy that then fails swaps it for "Couldn't copy", unless a later
  // copy has been asked for since (its own outcome stands) or the dialog has gone.
  const lastCopyRef = useRef(0);
  useEffect(() => () => { lastCopyRef.current = -1; }, []);
  const copyPaths = useCallback((paths: string[]) => {
    const key = paths.join('\n');
    lastCopyRef.current += 1;
    const copy = lastCopyRef.current;
    setOutcomeFor({ key, auto: false, ok: true });
    mainApi.copyFilesToClipboard(paths).catch((err: unknown) => {
      console.warn('Unable to copy the exported file', err);
      if (copy === lastCopyRef.current) setOutcomeFor({ key, auto: false, ok: false });
    });
  }, [setOutcomeFor]);

  // Cut: copied as Ctrl+C, then ClipPress sends the export (and with the tick, its original) to the Recycle Bin once
  // nothing can still paste it (src/main/cutFiles.ts).
  const cutPaths = useCallback((paths: string[]) => {
    const key = paths.join('\n');
    lastCopyRef.current += 1;
    const copy = lastCopyRef.current;
    setOutcomeFor({ key, auto: false, ok: true });
    mainApi.cutFilesToClipboard(paths, cutRecyclesOriginal ? originalPath : undefined).catch((err: unknown) => {
      console.warn('Unable to cut the exported file', err);
      if (copy === lastCopyRef.current) setOutcomeFor({ key, auto: false, ok: false });
    });
  }, [cutRecyclesOriginal, originalPath, setOutcomeFor]);

  // Discord: copied as Ctrl+C (its tick at once), then main brings Discord forward to paste it in
  // (src/main/discord.ts); the words follow once main says whether Discord came. A second click is ignored until that
  // call returns, and the second click of a double click always is.
  const sharingRef = useRef(false);
  const copyForDiscord = useCallback((e: MouseEvent) => {
    if (e.detail > 1 || sharingRef.current) return;
    sharingRef.current = true;
    const key = copyFiles.join('\n');
    lastCopyRef.current += 1;
    const copy = lastCopyRef.current;
    setOutcomeFor({ key, auto: false, ok: true });
    mainApi.copyFilesForDiscord(copyFiles).then((started) => {
      if (copy === lastCopyRef.current) sayOutcome({ key, auto: false, ok: true, words: started ? 'paste' : 'copied' });
    }, (err: unknown) => {
      console.warn('Unable to copy the exported file for Discord', err);
      if (copy === lastCopyRef.current) setOutcomeFor({ key, auto: false, ok: false });
    }).finally(() => { sharingRef.current = false; });
  }, [copyFiles, sayOutcome, setOutcomeFor]);

  // The copy helper stays ready while the result is up (an export started it).
  useEffect(() => {
    if (canCopy) mainApi.warmCopyHelper().catch((err: unknown) => console.warn('Unable to start the copy helper', err));
  }, [canCopy]);

  const mainKey = copyFiles.join('\n');
  useEffect(() => {
    if (autoCopied != null) showOutcome(mainKey, true, autoCopied);
  }, [autoCopied, mainKey, showOutcome]);

  // Ctrl+C in the dialog copies the video, unless some text is selected; Ctrl+X cuts it.
  useEffect(() => {
    if (!canCopy || copyFiles.length === 0) return undefined;
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || (e.code !== 'KeyC' && e.code !== 'KeyX') || e.shiftKey || e.altKey) return;
      if ((window.getSelection()?.toString() ?? '') !== '') return;
      e.preventDefault();
      if (e.code === 'KeyX') cutPaths(copyFiles);
      else copyPaths(copyFiles);
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [canCopy, copyFiles, copyPaths, cutPaths]);

  const single = files.length === 1 ? files[0] : undefined;
  // A click or Ctrl+C ticks every picture it took.
  const isCopied = (path: string) => ticked != null && ticked.split('\n').includes(path);
  // Words only for a copy the user didn't just click: the one after exporting, or one that failed; and for Discord,
  // the one thing left to do (or, when Discord didn't come, only that it was copied).
  let statusText: ReactNode;
  if (outcome != null && !outcome.ok) statusText = t('Couldn\'t copy');
  else if (outcome?.words === 'paste') statusText = <Trans>Press <PasteKeys /> in a chat</Trans>;
  else if (outcome?.auto || outcome?.words === 'copied') statusText = t('Copied to clipboard');

  return (
    <div className={styles['result']}>
      {single != null && (
        <div className={styles['single']}>
          <FileCard
            path={single}
            thumbnail={facts[single]?.thumbnail}
            copied={isCopied(single)}
            onCopy={canCopy ? () => copyPaths(copyFiles) : undefined}
            onCut={canCopy ? () => cutPaths(copyFiles) : undefined}
            canCutOriginal={originalPath != null}
          />
          <FileName path={single} />
          <div className={styles['facts']}>{formatFacts(facts[single] ?? {}) || ' '}</div>
        </div>
      )}

      {files.length > 1 && (
        <ul className={styles['list']}>
          {files.map((path) => (
            <li key={path} className={styles['row']}>
              <FileCard small path={path} thumbnail={facts[path]?.thumbnail} copied={isCopied(path)} onCopy={canCopy ? () => copyPaths([path]) : undefined} />
              <div className={styles['rowText']}>
                <FileName path={path} />
                <div className={styles['facts']}>{formatFacts(facts[path] ?? {}) || ' '}</div>
              </div>
            </li>
          ))}
        </ul>
      )}

      {highlight != null && <div className={styles['highlight']}>{highlight}</div>}

      {warnings.length > 0 && (
        <ul className={styles['warnings']}>
          {warnings.map((warning) => <li key={warning}><FiAlertTriangle aria-hidden />{warning}</li>)}
        </ul>
      )}

      <div className={styles['footer']}>
        {details != null && (
          <button type="button" className={styles['detailsToggle']} aria-expanded={detailsOpen} onClick={() => setDetailsOpen((open) => !open)}>
            {detailsOpen ? <FiChevronDown aria-hidden /> : <FiChevronRight aria-hidden />}
            {t('Details')}
          </button>
        )}
        <span className={styles['status']} aria-live="polite">
          {statusText != null && outcome != null && (
            <span
              key={outcome.id}
              className={[styles['statusText'], ...(outcome.ok ? [] : [styles['statusFailed']])].join(' ')}
              style={{ animationDuration: `${getShowMs(outcome)}ms` }}
            >
              {statusText}
            </span>
          )}
        </span>
        <div className={styles['actions']}>
          {canCopy && hasDiscord && copyFiles.length > 0 && (
            <DialogButton onClick={copyForDiscord} title={copyFiles.length > 1 ? t('Open Discord with the videos ready to paste') : t('Open Discord with the video ready to paste')}>
              <FaDiscord aria-hidden className={styles['discordIcon']} />
              {t('Discord')}
            </DialogButton>
          )}
          {actions}
        </div>
      </div>
      {details != null && detailsOpen && <div className={styles['detailsBody']}>{details}</div>}
    </div>
  );
}
