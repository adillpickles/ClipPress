import type { CleanupChoicesType } from './dialogs';

/**
 * What happens to the recording after an export, for Settings > Export > After exporting > "Clean up files". Follows
 * the export code in App.tsx: the clean-up runs only when "Do this automatically after each export" is on (and
 * then asks first if "Ask me each time" is on); without it, the simple editor still closes the recording when
 * "Close the recording" is ticked, and advanced mode keeps it open. Moving the original to the Recycle Bin is left out:
 * it has its own switch.
 */
export type AfterExportAction =
  | 'nothing'
  | 'close'
  | 'ask'
  | 'binTemp'
  | 'closeAndBinTemp'
  | 'binProject'
  | 'closeAndBinProject'
  | 'binTempAndProject'
  | 'closeAndBinTempAndProject';

export default function getAfterExportAction(choices: CleanupChoicesType, simpleMode: boolean): AfterExportAction {
  if (!choices.cleanupAfterExport) return simpleMode && choices.closeFile ? 'close' : 'nothing';
  if (choices.askForCleanup) return 'ask';

  const temp = choices.trashTmpFiles;
  const project = choices.trashProjectFile === true;
  const close = choices.closeFile;
  if (temp && project) return close ? 'closeAndBinTempAndProject' : 'binTempAndProject';
  if (temp) return close ? 'closeAndBinTemp' : 'binTemp';
  if (project) return close ? 'closeAndBinProject' : 'binProject';
  return close ? 'close' : 'nothing';
}

/**
 * Whether the recording closes once an export is done, in the simple editor: "Close the recording" without the automatic
 * clean-up (which closes it itself when it runs), and only after something was written and the recording is still open (moving the
 * original to the Recycle Bin closed it already).
 */
export function shouldCloseAfterExport({ simpleMode, cleanupChoices, cleanupRan, closedForRecycling, exportedCount }: {
  simpleMode: boolean,
  cleanupChoices: CleanupChoicesType,
  /** The clean-up ran after this export (asked or automatically). */
  cleanupRan: boolean,
  closedForRecycling: boolean,
  exportedCount: number,
}) {
  return simpleMode && !cleanupRan && !closedForRecycling && exportedCount > 0 && !cleanupChoices.cleanupAfterExport && cleanupChoices.closeFile;
}

/**
 * Whether the original's edits go to the Recycle Bin with it after an export: Settings > Editing > Your edits >
 * "Recycle edits with the original" (`recycleEdits`), unless the clean-up that runs after this export (asked, or done
 * automatically) has "Move the project file" unticked. That box is a choice made for this export, so it decides.
 */
export function shouldRecycleEditsWithOriginal(recycleEdits: boolean, cleanupChoices: CleanupChoicesType | undefined) {
  return recycleEdits && (cleanupChoices == null || cleanupChoices.trashProjectFile === true);
}

/**
 * Whether the original goes to the Recycle Bin after an export. When the clean-up dialog was shown for this export
 * (`asked`), its "Move the original recording" box decides, and Cancel keeps it; otherwise Settings > Export > After
 * exporting > "Move the original to the Recycle Bin" (`recycleOriginal`) does.
 */
export function shouldRecycleOriginalAfterExport(recycleOriginal: boolean, asked: boolean, cleanupChoices: CleanupChoicesType | undefined) {
  return asked ? cleanupChoices?.trashSourceFile === true : recycleOriginal;
}
