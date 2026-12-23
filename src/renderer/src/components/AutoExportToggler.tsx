import { memo } from 'react';
import useTranslation from '../hooks/useTranslation';

import useUserSettings from '../hooks/useUserSettings';
import Select from './Select';

/** What an export does with the tracks it can't cut (data tracks): saves them to their own files, or leaves them out. */
function AutoExportToggler({ id }: { /** For a label that names it (Settings' row). */ id?: string }) {
  const { t } = useTranslation();
  const { autoExportExtraStreams, setAutoExportExtraStreams } = useUserSettings();

  return (
    <Select
      id={id}
      value={autoExportExtraStreams ? 'extract' : 'discard'}
      onChange={(e) => setAutoExportExtraStreams(e.target.value === 'extract')}
      aria-label={id == null ? t('Tracks that cannot be cut') : undefined}
    >
      <option value="extract">{t('Extract')}</option>
      <option value="discard">{t('Discard')}</option>
    </Select>
  );
}

export default memo(AutoExportToggler);
