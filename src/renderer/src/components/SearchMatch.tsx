import type { ReactNode } from 'react';

import { matchesSearch, useSettingsSearch } from './settingsSearch';

/** Shows `children` while the settings search matches `texts`: rows that aren't a SettingRow. */
export default function SearchMatch({ texts, children }: { texts: string[], children: ReactNode }) {
  return useSettingsSearch((query) => matchesSearch(query, ...texts)) ? children : null;
}
