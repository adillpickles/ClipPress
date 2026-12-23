import type { Config } from '../../common/types';
import startupInfo from './startupInfo';

/** The settings as they were when the page loaded, before anything on it could change them. */
// eslint-disable-next-line import/prefer-default-export
export const startSettings: Config = JSON.parse(startupInfo.settingsJson);
