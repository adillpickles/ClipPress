import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';

import { getLanguageFromSystem, mapLang } from '../../common/i18n';
import type { SupportedLanguage } from '../../common/i18n';
import createJsonFileBackend from '../../common/i18nJsonBackend';
import startupInfo from './startupInfo';
import { startSettings } from './startSettings';

const { readFileSync } = window.require('fs');
const { join } = window.require('path');

/**
 * The language the page starts in: the saved one (null: the system's, detected below). Read now and the file read
 * synchronously (~1 ms), so the first render already has its text: no suspended render, and no change to the same
 * language once App mounts, which re-rendered every text before the first paint.
 */
export const startLanguage = startSettings.language;


// See also main

// https://github.com/i18next/react-i18next/blob/master/example/react/src/i18n.js
// https://github.com/i18next/i18next/issues/869
i18n
  .use(createJsonFileBackend({ loadPath: (lng, ns) => join(startupInfo.localesDir, mapLang(lng as SupportedLanguage), `${ns}.json`), readText: (path) => readFileSync(path, 'utf8') }))
  // Not app.getLocale(): it needs Chromium's language files, and only the English one ships.
  .use({ type: 'languageDetector', async: false, detect: () => getLanguageFromSystem(startupInfo.preferredSystemLanguages) })
  .use(initReactI18next)
  // See also i18next.config.base.ts
  .init({
    ...startupInfo.commonI18nOptions,
    ...(startLanguage != null && { lng: startLanguage }),
    initAsync: false,

    interpolation: {
      escapeValue: false, // not needed for react as it escapes by default
    },
  });

// eslint-disable-next-line unicorn/prefer-export-from
export default i18n;
