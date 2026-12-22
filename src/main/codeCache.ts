const modes = ['none', 'bypassHeatCheck', 'bypassHeatCheckAndEagerCompile'] as const;

export type CodeCacheMode = typeof modes[number];

/**
 * How V8 keeps the page's compiled code between starts. ClipPress always uses the default: only the scripts that
 * measure the start set CLIPPRESS_CODE_CACHE, to compare it with no cache and with compiling everything up front.
 * Any other value is ignored, and none of the three changes what the page may do or what the user sees.
 */
export function getCodeCacheMode(value: string | undefined): CodeCacheMode {
  return modes.find((mode) => mode === value) ?? 'bypassHeatCheck';
}

export default getCodeCacheMode(process.env['CLIPPRESS_CODE_CACHE']);
