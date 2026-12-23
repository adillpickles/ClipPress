import type { ReactNode } from 'react';

import HelpTip from './HelpTip';
import SearchHighlight from './SearchHighlight';
import { isFoundInHelp, settingMatchesSearch, useSettingsGroup, useSettingsSearch } from './settingsSearch';
import styles from './Settings.module.css';

/**
 * One setting: a short name on the left, the control on the right. What it does is behind a small "i"
 * (hover or focus), so the screen isn't full of explanations; a live value (a folder, a percentage, a status)
 * stays visible under the name.
 */
export default function SettingRow({ label, revert, description, details, value, children, controlId, keywords }: {
  label: ReactNode,
  /** A ↺ back to the default, just before the control (as Clips folder's and Save exports to's). */
  revert?: ReactNode,
  /** What the setting does: shown on hover or focus of the "i". */
  description?: ReactNode,
  /** More about it, shown in the same bubble under the description. */
  details?: ReactNode,
  /** The current value or state, always shown under the name. */
  value?: ReactNode,
  children: ReactNode,
  /** The id of the control, so that the label focuses it. */
  controlId?: string | undefined,
  /** More words the Settings search finds it by. */
  keywords?: string | undefined,
}) {
  const group = useSettingsGroup();
  const setting = { label, description, details, keywords, group };
  // Found by its explanation alone: the "i" lights up, since the name shows nothing found.
  const found = useSettingsSearch((query) => (settingMatchesSearch(query, setting) ? (isFoundInHelp(query, setting) ? 'inHelp' : 'shown') : 'hidden'));
  if (found === 'hidden') return null;
  const hasHelp = description != null || details != null;
  const highlight = (node: ReactNode) => (typeof node === 'string' ? <SearchHighlight text={node} /> : node);

  return (
    <div className={styles['row']} data-setting-row="">
      <div className={styles['rowText']}>
        <div className={styles['rowLabel']}>
          {controlId != null ? <label htmlFor={controlId}>{highlight(label)}</label> : highlight(label)}
          {hasHelp && (
            <HelpTip lit={found === 'inHelp'}>
              {description != null && <p>{highlight(description)}</p>}
              {details != null && <p>{highlight(details)}</p>}
            </HelpTip>
          )}
        </div>
        {value != null && <div className={styles['rowValue']}>{value}</div>}
      </div>
      {/* Always in the same two places, so the control isn't made again when the ↺ comes or goes (a dropdown keeps focus). */}
      <div className={styles['rowControl']}>{revert}{children}</div>
    </div>
  );
}
