// eslint-disable-line unicorn/filename-case
import i18n from 'i18next';

interface Parameter {
  value: string,
  label: () => string,
  hint: () => string,
  /** The only values it can have. */
  options?: () => { value: string, label: string }[],
}

const parametersRaw = {
  blackdetect: {
    black_min_duration: {
      value: '2.0',
      label: () => i18n.t('Shortest black scene, in seconds'),
      hint: () => i18n.t('Shorter ones are left out.'),
    },
    picture_black_ratio_th: {
      value: '0.98',
      label: () => i18n.t('Black picture threshold'),
      hint: () => i18n.t('How much of a picture must be black, from 0 to 1.'),
    },
    pixel_black_th: {
      value: '0.10',
      label: () => i18n.t('Black pixel threshold'),
      hint: () => i18n.t('How dark a pixel must be to count as black, from 0 to 1. Higher counts more of them.'),
    },
    mode: {
      value: '1',
      label: () => i18n.t('Make segments of'),
      hint: () => i18n.t('What lies between runs from the middle of one black scene to the middle of the next.'),
      options: () => [
        { value: '1', label: i18n.t('The black scenes') },
        { value: '2', label: i18n.t('What lies between') },
      ],
    },
  },
  silencedetect: {
    noise: {
      value: '-60dB',
      label: () => i18n.t('Loudest noise to ignore'),
      hint: () => i18n.t('In dB (such as -60dB), or as a ratio (such as 0.001). Quieter than this counts as silence.'),
    },
    duration: {
      value: '2.0',
      label: () => i18n.t('Shortest silence, in seconds'),
      hint: () => i18n.t('Shorter ones are left out.'),
    },
    mode: {
      value: '1',
      label: () => i18n.t('Make segments of'),
      hint: () => i18n.t('What lies between runs from the middle of one silence to the middle of the next.'),
      options: () => [
        { value: '1', label: i18n.t('The silences') },
        { value: '2', label: i18n.t('What lies between') },
      ],
    },
  },
  sceneChange: {
    minChange: {
      value: '0.3',
      label: () => i18n.t('Smallest change'),
      hint: () => i18n.t('How different two frames must be to start a new scene, from 0 to 1. Between 0.3 and 0.5 works for most videos.'),
    },
  },
} satisfies Record<string, Record<string, Parameter>>;

export type FfmpegDialog = keyof typeof parametersRaw;

// widen types
export const parameters: Record<FfmpegDialog, Record<string, Parameter>> = parametersRaw;

export const getHint = (dialogType: FfmpegDialog, param: string) => parameters[dialogType][param]?.hint();
export const getLabel = (dialogType: FfmpegDialog, param: string) => parameters[dialogType][param]?.label();
export const getOptions = (dialogType: FfmpegDialog, param: string) => parameters[dialogType][param]?.options?.();
