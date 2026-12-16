/**
 * Advanced mode (the classic editor) is unfinished, so it is opt-in: until the user turns it on in Settings, the app
 * always runs the new editor. The last picked mode stays saved, so turning it back on brings that mode back.
 */
export default function getEffectiveSimpleMode({ enableAdvancedMode, simpleMode }: { enableAdvancedMode: boolean, simpleMode: boolean }) {
  return !enableAdvancedMode || simpleMode;
}

/**
 * Settings' "Show advanced options": as it was last switched, or, until it has been, on in advanced mode and off in the
 * simple editor (which is how it started before it was remembered).
 */
export function getShowAdvancedSettings({ showAdvancedSettings, simpleMode }: { showAdvancedSettings: boolean | undefined, simpleMode: boolean }) {
  return showAdvancedSettings ?? !simpleMode;
}
