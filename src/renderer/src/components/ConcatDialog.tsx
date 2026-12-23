import type { Dispatch, SetStateAction } from 'react';
import { memo, useState, useCallback, useEffect, useId, useMemo } from 'react';
import { FaExclamationTriangle } from 'react-icons/fa';
import { FiAlertTriangle, FiCheck, FiChevronDown, FiChevronRight } from 'react-icons/fi';
import invariant from 'tiny-invariant';
import pMap from 'p-map';
import useTranslation from '../hooks/useTranslation';

import type { FileFfprobeMeta } from '../ffmpeg';
import { readFileFfprobeMeta, getDefaultOutFormat, mapRecommendedDefaultFormat } from '../ffmpeg';
import OutputFormatSelect from './OutputFormatSelect';
import useUserSettings from '../hooks/useUserSettings';
import { isMov } from '../util/streams';
import { getOutDir, readFileStats } from '../util';
import type { FFprobeStream } from '../../../common/ffprobe';
import Button, { DialogButton } from './Button';
import type { GeneratedOutFileNames, GenerateMergedOutFileNames } from '../util/outputNameTemplate';
import { defaultMergedFileTemplate } from '../util/outputNameTemplate';
import { warningColor } from '../colors';
import * as Dialog from './Dialog';
import FileNameTemplateEditor from './FileNameTemplateEditor';
import type { FileStats } from '../types';
import OutDirSelector from './OutDirSelector';
import AnimatedHeight from './AnimatedHeight';
import HelpTip from './HelpTip';
import SettingRow from './SettingRow';
import Switch from './Switch';
import styles from './ConcatDialog.module.css';
import exportStyles from './ExportConfirm.module.css';

const { basename } = window.require('path');


type Problem = { index: number, type: 'extraneous' }
  | { index: number, type: 'parameter_mismatch', key: string, values: [string | number | undefined, string | number | undefined] };

/** How a file compares with the first one, once checked. */
function FileCheck({ checked, failed, isFirst, problems }: { checked: boolean, failed: boolean, isFirst: boolean, problems: Problem[] | undefined }) {
  const { t } = useTranslation();

  if (!checked) return failed ? null : <span className={styles['fileStatus']}>{t('Checking…')}</span>;
  if (isFirst) return null;
  if (problems == null) return <span className={styles['fileStatus']}><FiCheck className={styles['fileMatches']} aria-hidden />{t('Matches')}</span>;

  return (
    <Dialog.Root>
      <Dialog.Trigger asChild>
        <button type="button" className={styles['differences']}><FiAlertTriangle aria-hidden />{t('Differs')}</button>
      </Dialog.Trigger>

      <Dialog.Portal>
        <Dialog.Overlay />
        <Dialog.Content aria-describedby={undefined} style={{ width: '32rem' }}>
          <Dialog.Title>{t('What differs')}</Dialog.Title>

          <div className={styles['differenceList']}>
            <div className={[styles['differenceRow'], styles['differenceHeadings']].join(' ')}>
              <span />
              <span>{t('This file')}</span>
              <span>{t('First file')}</span>
            </div>
            {problems.map((problem) => (
              <div key={JSON.stringify(problem)} className={styles['differenceRow']}>
                <span className={styles['differenceName']}>
                  {t('Track {{num}}', { num: problem.index + 1 })}
                  {problem.type === 'parameter_mismatch' && ` · ${problem.key}`}
                </span>
                {problem.type === 'extraneous' ? (
                  <span className={styles['differenceWide']}>{t('Not in the first file')}</span>
                ) : (
                  <>
                    <span>{problem.values[0] ?? t('N/A')}</span>
                    <span>{problem.values[1] ?? t('N/A')}</span>
                  </>
                )}
              </div>
            ))}
          </div>

          <Dialog.CloseButton />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function ConcatDialog({ isShown, onHide, paths, mergedFileTemplate, generateMergedFileNames, onConcat, alwaysConcatMultipleFiles, setAlwaysConcatMultipleFiles, fileFormat, setFileFormat, detectedFileFormat, setDetectedFileFormat, onOutputFormatUserChange }: {
  isShown: boolean,
  onHide: () => void,
  paths: string[],
  mergedFileTemplate: string,
  generateMergedFileNames: GenerateMergedOutFileNames,
  onConcat: (a: { paths: string[], includeAllStreams: boolean, streams: FFprobeStream[], fileFormat: string, clearBatchFilesAfterConcat: boolean, generatedFileNames: GeneratedOutFileNames }) => Promise<void>,
  alwaysConcatMultipleFiles: boolean,
  setAlwaysConcatMultipleFiles: (a: boolean) => void,
  fileFormat: string | undefined,
  setFileFormat: Dispatch<SetStateAction<string | undefined>>,
  detectedFileFormat: string | undefined,
  setDetectedFileFormat: Dispatch<SetStateAction<string | undefined>>,
  onOutputFormatUserChange: (newFormat: string) => void,
}) {
  const { t } = useTranslation();
  const { preserveMovData, setPreserveMovData, segmentsToChapters, setSegmentsToChapters, preserveMetadataOnMerge, setPreserveMetadataOnMerge, customOutDir, setMergedFileTemplate, outFormatLocked } = useUserSettings();

  const [includeAllStreams, setIncludeAllStreams] = useState(false);
  const [allFilesMeta, setAllFilesMeta] = useState<Record<string, { ffprobeMeta: FileFfprobeMeta, stats: FileStats }>>({});
  const [clearBatchFilesAfterConcat, setClearBatchFilesAfterConcat] = useState(false);
  const [enableReadFileMeta, setEnableReadFileMeta] = useState(false);
  const [uniqueSuffix, setUniqueSuffix] = useState(() => Date.now());
  const [checkFailed, setCheckFailed] = useState(false);
  const [showOptions, setShowOptions] = useState(false);
  const checkId = useId();

  const firstPath = useMemo(() => paths[0], [paths]);

  const outputDir = getOutDir(customOutDir, firstPath);

  const generateFileNames = useCallback(async (template: string) => {
    invariant(fileFormat != null && outputDir != null);

    const sourceFiles = paths.map((path) => ({
      path,
      ...allFilesMeta[path],
    }));

    return generateMergedFileNames({ template, sourceFiles, fileFormat, outputDir, epochMs: uniqueSuffix });
  }, [allFilesMeta, fileFormat, generateMergedFileNames, outputDir, paths, uniqueSuffix]);

  useEffect(() => {
    if (!isShown) {
      // todo
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setAllFilesMeta({});
    }
  }, [isShown, setDetectedFileFormat, setFileFormat]);

  const matchingFilesMeta = useMemo(() => {
    if (paths.length === 0) return undefined;
    const filtered = paths.flatMap((path) => (allFilesMeta[path] ? [[path, allFilesMeta[path]] as const] : []));
    return filtered.length === paths.length ? filtered : undefined;
  }, [allFilesMeta, paths]);

  const problemsByFile = useMemo(() => {
    if (!matchingFilesMeta) return {};
    const allFilesMetaExceptFirstFile = matchingFilesMeta.slice(1);
    const [, firstFileMeta] = matchingFilesMeta[0]!;
    const problems: Record<string, Problem[]> = {};

    function addProblem(path: string, error: Problem) {
      if (!problems[path]) problems[path] = [];
      problems[path]!.push(error);
    }

    allFilesMetaExceptFirstFile.forEach(([path, { ffprobeMeta: { streams } }]) => {
      streams.forEach((stream, i) => {
        const referenceStream = firstFileMeta.ffprobeMeta.streams[i];
        if (!referenceStream) {
          addProblem(path, { type: 'extraneous', index: stream.index });
          return;
        }
        // check all these parameters
        // avg_frame_rate is not checked: it often differs slightly between files that join fine, e.g. variable frame rate recordings (LosslessCut #2759)
        (['codec_name', 'width', 'height', 'pix_fmt', 'level', 'profile', 'sample_fmt', 'r_frame_rate', 'time_base'] as const).forEach((key) => {
          const val = stream[key];
          const referenceVal = referenceStream[key];
          if (val !== referenceVal) {
            addProblem(path, { type: 'parameter_mismatch', index: stream.index, key, values: [String(val), referenceVal] });
          }
        });
      });
    });
    return problems;
  }, [matchingFilesMeta]);

  useEffect(() => {
    if (!isShown) return undefined;

    const abortController = new AbortController();

    invariant(firstPath != null);

    // eslint-disable-next-line react-hooks/set-state-in-effect
    setCheckFailed(false);

    (async () => {
      const pathsToFetchMetaFrom = enableReadFileMeta ? paths : [firstPath];

      const newMetaEntries = await pMap(pathsToFetchMetaFrom, async (path) => {
        abortController.signal.throwIfAborted();
        const stats = await readFileStats(path);
        return [
          path,
          {
            ffprobeMeta: await readFileFfprobeMeta(path),
            stats: {
              size: stats.size,
              atime: stats.atimeMs,
              mtime: stats.mtimeMs,
              ctime: stats.ctimeMs,
              birthtime: stats.birthtimeMs,
            },
          },
        ] as const;
      }, { concurrency: 1 });

      const firstFileMeta = newMetaEntries[0]?.[1];
      invariant(firstFileMeta);
      const fileFormatNew = await getDefaultOutFormat({ filePath: firstPath, fileMeta: firstFileMeta.ffprobeMeta });

      abortController.signal.throwIfAborted();

      // state mutations:

      setDetectedFileFormat(fileFormatNew);
      if (outFormatLocked) {
        setFileFormat(outFormatLocked);
      } else {
        setFileFormat(mapRecommendedDefaultFormat({ sourceFormat: fileFormatNew, streams: firstFileMeta.ffprobeMeta.streams }).format);
      }
      setAllFilesMeta((existing) => ({ ...existing, ...Object.fromEntries(newMetaEntries) }));
      setUniqueSuffix(Date.now());
    })().catch((err) => {
      if (err instanceof Error && err.name === 'AbortError') return;
      console.error(err);
      if (!abortController.signal.aborted) setCheckFailed(true);
    });

    return () => abortController.abort();
  }, [enableReadFileMeta, firstPath, isShown, outFormatLocked, paths, setDetectedFileFormat, setFileFormat]);

  const onConcatClick = useCallback(async () => {
    invariant(firstPath != null);
    invariant(fileFormat != null);
    invariant(outputDir != null);
    const firstFileMeta = allFilesMeta[firstPath];
    invariant(firstFileMeta != null);

    const generatedFileNames = await generateFileNames(mergedFileTemplate);

    await onConcat({ paths, includeAllStreams, streams: firstFileMeta.ffprobeMeta.streams, fileFormat, clearBatchFilesAfterConcat, generatedFileNames });
  }, [firstPath, fileFormat, outputDir, allFilesMeta, generateFileNames, mergedFileTemplate, onConcat, paths, includeAllStreams, clearBatchFilesAfterConcat]);

  const handleReadFileMetaCheckedChange = useCallback((checked: boolean) => {
    setEnableReadFileMeta(checked);
    setAllFilesMeta({});
  }, []);

  const renderSwitch = (id: string, label: string, isOn: boolean, onChange: (turnOn: boolean) => void, description?: string, note?: string) => (
    <SettingRow label={label} description={description} value={note} controlId={`${checkId}-${id}`}>
      <Switch id={`${checkId}-${id}`} checked={isOn} onCheckedChange={onChange} />
    </SettingRow>
  );

  return (
    <Dialog.Root open={isShown} onOpenChange={(open) => !open && onHide()}>
      <Dialog.Portal>
        <Dialog.Overlay />
        <Dialog.Content
          style={{ width: '40rem', padding: 0, overflow: 'hidden', display: 'flex', flexDirection: 'column' }}
          // Focus the dialog itself: its first control is an "i", whose bubble would open with it.
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            (e.currentTarget as HTMLElement | null)?.focus({ preventScroll: true });
          }}
        >
          <div className={styles['header']}>
            <Dialog.Title>{t('Join files')}</Dialog.Title>
            <Dialog.Description asChild>
              <div className={styles['description']}>
                {t('One after the other, in this order.')}
                <HelpTip>
                  <p>{t('The files should have the same format (codec), resolution and frame rate, like recordings made by the same app.')}</p>
                  <p>{t('To add an audio track to a video, use Tracks instead.')}</p>
                </HelpTip>
              </div>
            </Dialog.Description>
          </div>

          <div className={`consistent-scrollbar ${styles['body']}`}>
            <div>
              <ol className={`consistent-scrollbar ${styles['files']}`}>
                {paths.map((path, index) => (
                  <li key={path} className={styles['file']} title={path}>
                    <span className={styles['fileNum']}>{index + 1}</span>
                    <span className={styles['fileName']}>{basename(path)}</span>
                    {enableReadFileMeta && <FileCheck checked={matchingFilesMeta != null} failed={checkFailed} isFirst={index === 0} problems={problemsByFile[path]} />}
                  </li>
                ))}
              </ol>

              <div>{renderSwitch('check', t('Check that the files match'), enableReadFileMeta, handleReadFileMetaCheckedChange, t('Compares every file with the first one. Files that differ can make a video that doesn\'t play properly.'), enableReadFileMeta ? undefined : t('Not checked: files that differ might not play properly.'))}</div>

              <AnimatedHeight>
                {enableReadFileMeta && (checkFailed || Object.keys(problemsByFile).length > 0) && (
                  <div className={[exportStyles['notice'], exportStyles['noticeWarning']].join(' ')}>
                    <FaExclamationTriangle style={{ color: warningColor, flexShrink: 0, marginTop: '.15em' }} aria-hidden />
                    <span>{checkFailed ? t('Not every file could be read.') : t('Some files differ from the first one. You can still join them, but the video might not play properly.')}</span>
                  </div>
                )}
              </AnimatedHeight>
            </div>

            <section className={exportStyles['section']}>
              <div className={exportStyles['sectionHeading']}>{t('File')}</div>

              {fileFormat != null && (
                <FileNameTemplateEditor mode="merge-files" template={mergedFileTemplate} setTemplate={setMergedFileTemplate} defaultTemplate={defaultMergedFileTemplate} generateFileNames={generateFileNames} />
              )}

              <div className={exportStyles['metaRows']}>
                <div className={exportStyles['metaRow']}>
                  <div className={exportStyles['metaLabel']}>{t('Save to')}</div>
                  <div className={exportStyles['metaValue']} title={outputDir}>{outputDir}</div>
                  <OutDirSelector>
                    <Button size="sm">{t('Change')}</Button>
                  </OutDirSelector>
                </div>
                <div className={exportStyles['metaRow']}>
                  <div className={exportStyles['metaLabel']}>{t('Format')}</div>
                  <OutputFormatSelect disabled={fileFormat == null || detectedFileFormat == null} style={{ gridColumn: '2 / -1', width: '100%', minWidth: 0 }} detectedFileFormat={detectedFileFormat} fileFormat={fileFormat} onOutputFormatUserChange={onOutputFormatUserChange} />
                </div>
              </div>
            </section>

            <div>
              <div className={styles['moreOptions']}>
                <button type="button" className={exportStyles['disclosure']} onClick={() => setShowOptions((v) => !v)} aria-expanded={showOptions}>
                  {showOptions ? <FiChevronDown aria-hidden /> : <FiChevronRight aria-hidden />}
                  <span>{t('More options')}</span>
                </button>
                <HelpTip>{t('Joining also follows the other options of the export window.')}</HelpTip>
              </div>

              <AnimatedHeight>
                {showOptions && (
                  <div className={styles['optionRows']}>
                    {renderSwitch('all-tracks', t('Include all tracks'), includeAllStreams, setIncludeAllStreams, t('Every video, audio, subtitle and data track instead of just the main ones. Doesn\'t work with every kind of file.'))}
                    {renderSwitch('metadata', t('Preserve original metadata'), preserveMetadataOnMerge, setPreserveMetadataOnMerge, t('Makes joining slower.'))}
                    {fileFormat != null && isMov(fileFormat) && renderSwitch('mov', t('Preserve all MP4/MOV metadata'), preserveMovData, setPreserveMovData)}
                    {renderSwitch('chapters', t('Create a chapter for each file'), segmentsToChapters, setSegmentsToChapters, t('Makes joining slower.'))}
                    {renderSwitch('always', t('Open this window when I open several files'), alwaysConcatMultipleFiles, setAlwaysConcatMultipleFiles)}
                    {renderSwitch('clear', t('Clear the file list after joining'), clearBatchFilesAfterConcat, setClearBatchFilesAfterConcat)}
                  </div>
                )}
              </AnimatedHeight>
            </div>
          </div>

          <div className={styles['footer']}>
            <DialogButton disabled={fileFormat == null} onClick={onConcatClick} primary>{t('Join files')}</DialogButton>
          </div>

          <Dialog.CloseButton />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export default memo(ConcatDialog);
