import { useTranslation as useLibraryTranslation } from 'react-i18next';

const options = {};

/**
 * react-i18next's own, given the same options object every time: left out, it makes a new one on each call, and each
 * component showing text would take its language listener off and put it on again every time it's drawn.
 */
export default function useTranslation() {
  return useLibraryTranslation(undefined, options);
}
