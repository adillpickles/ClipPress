import type { BrowserWindow, MenuItem, MenuItemConstructorOptions } from 'electron';
// eslint-disable-next-line import/no-extraneous-dependencies
import electron from 'electron';
import { t } from 'i18next';

import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { licensesUrl, thanksUrl, usageUrl, troubleshootingUrl, featureRequestUrl, websiteUrl } from '../common/constants.js';
import formatVersion from '../common/formatVersion.js';
import { getMenuBarLabels } from '../common/menuBar.js';
import logger, { logFilePath } from './logger.js';
import { getConfigPath } from './configStore.js';


// menu-safe i18n.t:
// https://github.com/mifi/lossless-cut/issues/1456
const esc = (val: string) => val.replaceAll('&', '&&');

const { Menu } = electron;

// A link that can't open (no default browser) is only logged, not shown as an error dialog.
const openLink = (url: string) => electron.shell.openExternal(url).catch((err: unknown) => logger.warn('Could not open', url, err));

/** The licences of everything ClipPress ships (packaged next to it), else ClipPress's own licence online. */
function openLicenses() {
  const bundled = join(process.resourcesPath, 'licenses.txt');
  if (electron.app.isPackaged && existsSync(bundled)) {
    electron.shell.openPath(bundled).then((error) => { if (error) logger.warn('Could not open the licences', error); }).catch(() => undefined);
    return;
  }
  openLink(licensesUrl);
}

export default ({ app, mainWindow, newVersion, isStoreBuild, onCheckForUpdates, simpleMode }: {
  app: Electron.App, mainWindow: BrowserWindow, newVersion?: string | undefined, isStoreBuild: boolean,
  onCheckForUpdates: () => void,
  /** Simple mode shows a short Clips menu and leaves the power tools to advanced mode. */
  simpleMode: boolean,
}) => {
  const names = getMenuBarLabels(t);
  const send = (channel: string) => () => mainWindow.webContents.send(channel);
  // An item running an app action: its id is the action's name, so the title bar's menu shows the action's real keys.
  const action = (label: string, channel: string): MenuItemConstructorOptions => ({ id: channel, label: esc(label), click: send(channel) });

  // The everyday clip actions, as a menu (simple mode's replacement for the Segments menu).
  const clipsMenu: MenuItemConstructorOptions = {
    label: esc(names.clips),
    submenu: [
      action(t('New clip'), 'addSegment'),
      action(t('Split clip at playhead'), 'splitCurrentSegment'),
      action(t('Duplicate clip'), 'duplicateCurrentSegment'),
      action(t('Rename clip…'), 'labelCurrentSegment'),
      // The same as Delete (the picked clips, else the selected one), so the menu shows that key.
      action(t('Remove clip'), 'removeSelectedClips'),
      { type: 'separator' },
      action(t('Add text'), 'addTextOverlay'),
      action(t('Zoom / crop clip…'), 'editCurrentSegmentCrop'),
      action(t('Change speed…'), 'changeCurrentSegmentSpeed'),
      action(t('Speed controls'), 'toggleSegmentSpeedControls'),
      { type: 'separator' },
      action(t('Clear all clips'), 'clearSegments'),
    ],
  };

  // todo TS mainWindow.webContents.send
  const menu: (MenuItemConstructorOptions | MenuItem)[] = [
    ...(process.platform === 'darwin' ? [{ role: 'appMenu' as const }] : []),

    {
      label: esc(names.file),
      submenu: [
        {
          id: 'openFilesDialog',
          label: esc(t('Open')),
          accelerator: 'CmdOrCtrl+O',
          async click() {
            mainWindow.webContents.send('openFilesDialog');
          },
        },
        {
          label: esc(t('Open folder')),
          async click() {
            mainWindow.webContents.send('openDirDialog');
          },
        },
        // A LosslessCut tool for stream URLs, which needs an export folder chosen first: advanced mode only.
        ...(simpleMode ? [] : [{
          label: esc(t('Open URL')),
          async click() {
            mainWindow.webContents.send('promptDownloadMediaUrl');
          },
        }]),
        { type: 'separator' },
        {
          id: 'closeCurrentFile',
          label: esc(t('Close')),
          accelerator: 'CmdOrCtrl+W',
          async click() {
            mainWindow.webContents.send('closeCurrentFile');
          },
        },
        // Batch lists and other project formats are advanced-mode tools. Simple mode keeps the LLC
        // project items, since autosave can be turned off.
        ...(simpleMode ? [] : [
          {
            label: esc(t('Close batch')),
            async click() {
              mainWindow.webContents.send('closeBatch');
            },
          },
        ] satisfies MenuItemConstructorOptions[]),
        { type: 'separator' },
        {
          // "LLC" is LosslessCut's name for its project files: the simple editor just says project.
          label: esc(simpleMode ? t('Import project…') : t('Import project (LLC)...')),
          click() {
            mainWindow.webContents.send('importEdlFile', 'llc');
          },
        },
        {
          label: esc(simpleMode ? t('Export project…') : t('Export project (LLC)...')),
          click() {
            mainWindow.webContents.send('exportEdlFile', 'llc');
          },
        },
        ...(simpleMode ? [] : [
          {
            label: esc(t('Import project')),
            submenu: [
              {
                label: esc(t('Times in seconds (CSV)')),
                click() {
                  mainWindow.webContents.send('importEdlFile', 'csv');
                },
              },
              {
                label: esc(t('Frame numbers (CSV)')),
                click() {
                  mainWindow.webContents.send('importEdlFile', 'csv-frames');
                },
              },
              {
                label: esc(t('Cutlist')),
                click() {
                  mainWindow.webContents.send('importEdlFile', 'cutlist');
                },
              },
              {
                label: esc(t('EDL')),
                click() {
                  mainWindow.webContents.send('importEdlFile', 'edl');
                },
              },
              {
                label: esc(t('Text chapters / YouTube')),
                click() {
                  mainWindow.webContents.send('importEdlFile', 'youtube');
                },
              },
              {
                label: esc(t('DaVinci Resolve / Final Cut Pro XML')),
                click() {
                  mainWindow.webContents.send('importEdlFile', 'xmeml');
                },
              },
              {
                label: esc(t('Final Cut Pro FCPX / FCPXML')),
                click() {
                  mainWindow.webContents.send('importEdlFile', 'fcpxml');
                },
              },
              {
                label: esc(t('CUE sheet file')),
                click() {
                  mainWindow.webContents.send('importEdlFile', 'cue');
                },
              },
              {
                label: esc(t('PotPlayer Bookmarks (.pbf)')),
                click() {
                  mainWindow.webContents.send('importEdlFile', 'pbf');
                },
              },
              {
                label: esc(t('Subtitles (SRT)')),
                click() {
                  mainWindow.webContents.send('importEdlFile', 'srt');
                },
              },
              {
                label: esc(t('DV Analyzer Summary.txt')),
                click() {
                  mainWindow.webContents.send('importEdlFile', 'dv-analyzer-summary-txt');
                },
              },
              {
                label: esc(t('OpenTimelineIO')),
                click() {
                  mainWindow.webContents.send('importEdlFile', 'otio');
                },
              },
            ],
          },
          {
            label: esc(t('Export project')),
            submenu: [
              {
                label: esc(t('Times in seconds (CSV)')),
                click() {
                  mainWindow.webContents.send('exportEdlFile', 'csv');
                },
              },
              {
                label: esc(t('Timestamps (CSV)')),
                click() {
                  mainWindow.webContents.send('exportEdlFile', 'csv-human');
                },
              },
              {
                label: esc(t('Frame numbers (CSV)')),
                click() {
                  mainWindow.webContents.send('exportEdlFile', 'csv-frames');
                },
              },
              {
                label: esc(t('Timestamps (TSV/TXT)')),
                click() {
                  mainWindow.webContents.send('exportEdlFile', 'tsv-human');
                },
              },
              {
                label: esc(t('Subtitles (SRT)')),
                click() {
                  mainWindow.webContents.send('exportEdlFile', 'srt');
                },
              },
              {
                label: esc(t('Start times as YouTube Chapters')),
                click() {
                  mainWindow.webContents.send('exportYouTube');
                },
              },
            ],
          },
        ] satisfies MenuItemConstructorOptions[]),
        { type: 'separator' },
        {
          label: esc(t('Convert to supported format')),
          click() {
            mainWindow.webContents.send('html5ify');
          },
        },
        // The simple editor has no Tools menu: its one tool for everyone lives here.
        ...(simpleMode ? [{
          label: esc(t('Join files…')),
          click() {
            mainWindow.webContents.send('concatBatch');
          },
        }] satisfies MenuItemConstructorOptions[] : []),
        // A repair that writes a full copy of the recording at once: with the other repair tools, in advanced mode.
        ...(simpleMode ? [] : [{
          label: esc(t('Fix incorrect duration')),
          click() {
            mainWindow.webContents.send('fixInvalidDuration');
          },
        }] satisfies MenuItemConstructorOptions[]),
        { type: 'separator' },
        {
          label: esc(t('Settings')),
          accelerator: 'CmdOrCtrl+,',
          click() {
            mainWindow.webContents.send('toggleSettings');
          },
        },
        // Due to Apple Review Guidelines, we cannot include an Exit menu item here
        // Apple has their own Quit from the app menu
        ...(process.platform !== 'darwin' ? [
          { type: 'separator' } as const,
          {
            label: esc(t('Exit')),
            click() {
              app.quit();
            },
          },
        ] : []),
      ],
    },

    {
      label: esc(names.edit),
      submenu: [
        // https://github.com/mifi/lossless-cut/issues/610
        // https://github.com/mifi/lossless-cut/issues/1183
        // The undo/redo roles only undo typing in a text field. Elsewhere these undo and redo editor
        // changes. Their keys are left to the page, so the editor's shortcuts and a text field's own
        // undo keep working (and don't run twice).
        ...(process.platform === 'darwin' ? [
          { role: 'undo' as const, label: esc(t('Undo')) },
          { role: 'redo' as const, label: esc(t('Redo')) },
        ] : [
          // The ids let the title bar's menu show the user's own keys for these.
          { id: 'undo', label: esc(t('Undo')), accelerator: 'Ctrl+Z', registerAccelerator: false, click: () => mainWindow.webContents.send('editMenuUndoRedo', 'undo') },
          { id: 'redo', label: esc(t('Redo')), accelerator: 'Ctrl+Y', registerAccelerator: false, click: () => mainWindow.webContents.send('editMenuUndoRedo', 'redo') },
        ]),
        { type: 'separator' },
        { role: 'cut', label: esc(t('Cut')) },
        { role: 'copy', label: esc(t('Copy')) },
        { role: 'paste', label: esc(t('Paste')) },
        { role: 'selectAll', label: esc(t('Select All')) },
        // Simple mode has it in the Clips panel's ⋯ menu.
        ...(simpleMode ? [] : [{ type: 'separator' as const }, action(t('Start over'), 'startOver')] satisfies MenuItemConstructorOptions[]),
        // The tracks are chosen in the export options in simple mode; extracting them is a power tool.
        ...(simpleMode ? [] : [{ type: 'separator' as const }, {
          label: esc(t('Tracks')),
          submenu: [
            {
              label: esc(t('Extract all tracks')),
              click() {
                mainWindow.webContents.send('extractAllStreams');
              },
            },
            {
              label: esc(t('Edit tracks / metadata tags')),
              click() {
                mainWindow.webContents.send('showStreamsSelector');
              },
            },
          ],
        }] satisfies MenuItemConstructorOptions[]),
      ],
    },

    simpleMode ? clipsMenu : {
      label: esc(names.segments),
      submenu: [
        {
          label: esc(t('Create num segments')),
          click() {
            mainWindow.webContents.send('createNumSegments');
          },
        },
        {
          label: esc(t('Create fixed duration segments')),
          click() {
            mainWindow.webContents.send('createFixedDurationSegments');
          },
        },
        {
          label: esc(t('Create byte sized segments')),
          click() {
            mainWindow.webContents.send('createFixedByteSizedSegments');
          },
        },
        {
          label: esc(t('Create random segments')),
          click() {
            mainWindow.webContents.send('createRandomSegments');
          },
        },

        { type: 'separator' },

        {
          label: esc(t('Reorder segments by start time')),
          click() {
            mainWindow.webContents.send('reorderSegsByStartTime');
          },
        },
        {
          label: esc(t('Shuffle segments order')),
          click() {
            mainWindow.webContents.send('shuffleSegments');
          },
        },

        { type: 'separator' },

        {
          label: esc(t('Combine overlapping segments')),
          click() {
            mainWindow.webContents.send('combineOverlappingSegments');
          },
        },
        {
          label: esc(t('Combine selected segments')),
          click() {
            mainWindow.webContents.send('combineSelectedSegments');
          },
        },
        {
          label: esc(t('Split segment at cursor')),
          click() {
            mainWindow.webContents.send('splitCurrentSegment');
          },
        },
        {
          label: esc(t('Invert all segments on timeline')),
          click() {
            mainWindow.webContents.send('invertAllSegments');
          },
        },
        {
          label: esc(t('Fill gaps between segments')),
          click() {
            mainWindow.webContents.send('fillSegmentsGaps');
          },
        },

        { type: 'separator' },

        {
          label: esc(t('Shift all segments on timeline')),
          click() {
            mainWindow.webContents.send('shiftAllSegmentTimes');
          },
        },
        {
          label: esc(t('Align segment times to keyframes')),
          click() {
            mainWindow.webContents.send('alignSegmentTimesToKeyframes');
          },
        },

        { type: 'separator' },

        {
          label: esc(t('Clear all segments')),
          click() {
            mainWindow.webContents.send('clearSegments');
          },
        },
      ],
    },

    {
      label: esc(names.view),
      submenu: [
        // The title bar has its own buttons for these.
        ...(process.platform === 'win32' && !simpleMode ? [
          { role: 'minimize' as const, label: esc(t('Minimize')) },
          // Electron's 'zoom' role only works on macOS.
          { label: esc(t('Maximize')), click: () => (mainWindow.isMaximized() ? mainWindow.unmaximize() : mainWindow.maximize()) },
        ] : []),
        { role: 'togglefullscreen', label: esc(t('Toggle Full Screen')) },
        { role: 'resetZoom', label: esc(t('Reset font size')) },
        { role: 'zoomIn', label: esc(t('Increase font size')) },
        { role: 'zoomOut', label: esc(t('Decrease font size')) },
      ],
    },

    // On Windows the windowMenu has a close Ctrl+W which clashes with File->Close shortcut
    // Also, Windows apps don't normally have a Window menu.
    // https://github.com/mifi/lossless-cut/discussions/2409
    ...(process.platform === 'darwin' ? [{ role: 'windowMenu' as const, label: esc(t('Window')) }] : []),

    // Advanced mode's tools (timecodes, scene detection, keyframes). In the simple editor Join files… is in File, and
    // the two items for looking under the hood are in Help, beside the log file.
    ...(simpleMode ? [] : [{
      label: esc(names.tools),
      submenu: [
        {
          label: esc(t('Merge/concatenate files')),
          click() {
            mainWindow.webContents.send('concatBatch');
          },
        },
        {
          label: esc(t('Set custom start offset/timecode')),
          click() {
            mainWindow.webContents.send('setStartTimeOffset');
          },
        },
        {
          label: esc(t('Detect black scenes')),
          click() {
            mainWindow.webContents.send('detectBlackScenes');
          },
        },
        {
          label: esc(t('Detect silent scenes')),
          click() {
            mainWindow.webContents.send('detectSilentScenes');
          },
        },
        {
          label: esc(t('Detect scene changes')),
          click() {
            mainWindow.webContents.send('detectSceneChanges');
          },
        },
        {
          label: esc(t('Read all keyframes')),
          click() {
            mainWindow.webContents.send('readAllKeyframes');
          },
        },
        {
          label: esc(t('Create segments from keyframes')),
          click() {
            mainWindow.webContents.send('createSegmentsFromKeyframes');
          },
        },
        { type: 'separator' },
        {
          id: 'toggleLastCommands',
          label: esc(t('Last ffmpeg commands')),
          click() { mainWindow.webContents.send('toggleLastCommands'); },
        },
        { type: 'separator' },
        { role: 'toggleDevTools', label: esc(t('Toggle Developer Tools')) },
      ],
    }] satisfies MenuItemConstructorOptions[]),
    {
      role: 'help',
      label: esc(names.help),
      submenu: [
        {
          label: esc(t('How to use')),
          click() { openLink(usageUrl); },
        },
        ...(!isStoreBuild ? [{ label: esc(t('Check for updates')), click: onCheckForUpdates }] : []),
        {
          label: esc(t('Troubleshooting')),
          click() { openLink(troubleshootingUrl); },
        },
        {
          id: 'toggleKeyboardShortcuts',
          label: esc(t('Keyboard & mouse shortcuts')),
          click() {
            mainWindow.webContents.send('toggleKeyboardShortcuts');
          },
        },
        {
          label: esc(t('ClipPress website')),
          click() { openLink(websiteUrl); },
        },
        { type: 'separator' },
        {
          label: esc(t('Report an error')),
          click() { mainWindow.webContents.send('openSendReportDialog'); },
        },
        {
          label: esc(t('Feature request')),
          click() { openLink(featureRequestUrl); },
        },
        ...(!isStoreBuild ? [{
          label: esc(`${t('Donate')} ❤️`),
          click() { openLink(thanksUrl); },
        }] : []),
        { type: 'separator' },
        {
          label: esc(t('Configuration file')),
          click() { electron.shell.showItemInFolder(getConfigPath()); },
        },
        {
          label: esc(t('Log file')),
          click() { electron.shell.openPath(logFilePath); },
        },
        ...(simpleMode ? [
          {
            id: 'toggleLastCommands',
            label: esc(t('Last ffmpeg commands')),
            click() { mainWindow.webContents.send('toggleLastCommands'); },
          },
          { role: 'toggleDevTools' as const, label: esc(t('Toggle Developer Tools')) },
        ] satisfies MenuItemConstructorOptions[] : []),
        { type: 'separator' },
        {
          label: esc(t('Licenses')),
          click() { openLicenses(); },
        },
        ...(process.platform !== 'darwin' ? [{ role: 'about' as const, label: esc(t('About ClipPress')) }] : []),
      ],
    },
  ];

  if (!isStoreBuild && newVersion) {
    menu.push({
      label: esc(t('New version!')),
      submenu: [
        {
          label: esc(t('View update {{version}}', { version: formatVersion(newVersion) })),
          click: onCheckForUpdates,
        },
      ],
    });
  }

  Menu.setApplicationMenu(Menu.buildFromTemplate(menu));
  // The custom title bar (AppChrome) draws the menu's top level itself, so tell it to redraw.
  if (!mainWindow.isDestroyed()) mainWindow.webContents.send('menuUpdated');

  if (process.platform !== 'darwin') {
    mainWindow.setAutoHideMenuBar(true);
    mainWindow.setMenuBarVisibility(false);
  }
};
