import type { TFunction } from 'i18next';

/**
 * The menu bar's names, left to right. Shared by the menu itself (main/menu.ts) and the title bar, which draws them from
 * its first picture on, before the menu is built.
 */
export function getMenuBarLabels(t: TFunction) {
  return {
    file: t('File'),
    edit: t('Edit'),
    clips: t('Clips'),
    segments: t('Segments'),
    view: t('View'),
    tools: t('Tools'),
    help: t('Help'),
  };
}

/** Those the title bar shows in each editor, in the menu's order. */
export function getMenuBarNames(t: TFunction, simpleMode: boolean) {
  const { file, edit, clips, segments, view, tools, help } = getMenuBarLabels(t);
  return simpleMode ? [file, edit, clips, view, help] : [file, edit, segments, view, tools, help];
}
