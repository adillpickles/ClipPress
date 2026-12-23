// eslint-disable-next-line import/no-extraneous-dependencies
import electron from 'electron';
import { join } from 'node:path';
import { readdir, readFile } from 'node:fs/promises';

import type { Config } from '../common/types.js';
import { getConfigFileState } from './configFileRecovery.js';
import { lookForNeighbourConfigFile } from './configStore.js';
import { importingPrefix } from './installFolderConfig.js';
import { getInstallationDir } from './installation.js';
import { pathExists } from './util.js';

const { app } = electron;
const configFileName = 'config.json';

/**
 * Whether several windows are allowed, read straight from the settings file before configStore's `init`, changing
 * nothing. Nothing if only `init` can tell: there is no readable file yet, or settings are still to be moved out of the
 * installation folder.
 */
export default async function peekAllowMultipleInstances({ customConfigDir }: { customConfigDir: string | undefined }) {
  try {
    const installDir = getInstallationDir();
    if (installDir != null) {
      if (await pathExists(join(installDir, configFileName))) return undefined;
      if ((await readdir(app.getPath('userData'))).some((name) => name.startsWith(importingPrefix))) return undefined;
    }
    // The same folder as init's.
    const dir = customConfigDir ?? (installDir == null ? await lookForNeighbourConfigFile() : undefined) ?? app.getPath('userData');
    const text = await readFile(join(dir, configFileName), 'utf8');
    if (getConfigFileState(text) !== 'ok') return undefined;
    // Off by default.
    return Boolean((JSON.parse(text) as Partial<Config>).allowMultipleInstances);
  } catch {
    return undefined;
  }
}
