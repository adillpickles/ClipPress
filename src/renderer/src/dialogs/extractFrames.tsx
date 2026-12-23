import i18n from 'i18next';

import getSwal from '../swal';


// eslint-disable-next-line import/prefer-default-export
export async function askExtractFramesAsImages({ segmentsNumFrames, plural, fps }: { segmentsNumFrames: number, plural: boolean, fps: number }) {
  const { value: captureChoice } = await getSwal().Swal.fire<string>({
    title: i18n.t('Save frames as images'),
    text: plural ? i18n.t('From the selected segments.') : i18n.t('From the current segment.'),
    input: 'radio',
    inputValue: 'thumbnailFilter',
    showCancelButton: true,
    confirmButtonText: i18n.t('Continue'),
    inputOptions: {
      thumbnailFilter: i18n.t('The best frame of every few seconds'),
      selectNthSec: i18n.t('One frame every few seconds'),
      selectNthFrame: i18n.t('One frame out of every few'),
      selectScene: i18n.t('Frames where the picture changes'),
      everyFrame: i18n.t('Every frame'),
    },
  });

  if (!captureChoice) return undefined;

  let filter: string | undefined;
  let estimatedMaxNumFiles = segmentsNumFrames;

  if (captureChoice === 'thumbnailFilter') {
    const { value } = await getSwal().Swal.fire({
      title: i18n.t('The best frame of every few seconds'),
      input: 'text',
      text: i18n.t('How many seconds?'),
      inputValue: 5,
      showCancelButton: true,
    });
    if (value == null) return undefined;
    const intervalFrames = Math.round(parseFloat(value) * fps);
    if (Number.isNaN(intervalFrames) || intervalFrames < 1 || intervalFrames > 1000) return undefined; // a too large value uses a lot of memory

    filter = `thumbnail=${intervalFrames}`;
    estimatedMaxNumFiles = Math.round(segmentsNumFrames / intervalFrames);
  }

  if (captureChoice === 'selectNthSec' || captureChoice === 'selectNthFrame') {
    let nthFrame: number;
    if (captureChoice === 'selectNthFrame') {
      const { value } = await getSwal().Swal.fire({
        title: i18n.t('One frame out of every few'),
        input: 'number',
        text: i18n.t('How many frames?'),
        inputValue: 30,
        showCancelButton: true,
      });
      if (value == null) return undefined;
      const intervalFrames = parseInt(value, 10);
      if (Number.isNaN(intervalFrames) || intervalFrames < 1) return undefined;
      nthFrame = intervalFrames;
    } else {
      const { value } = await getSwal().Swal.fire({
        title: i18n.t('One frame every few seconds'),
        input: 'text',
        text: i18n.t('How many seconds?'),
        inputValue: 5,
        showCancelButton: true,
      });
      if (value == null) return undefined;
      const intervalFrames = Math.round(parseFloat(value) * fps);
      if (Number.isNaN(intervalFrames) || intervalFrames < 1) return undefined;
      nthFrame = intervalFrames;
    }

    filter = `select=not(mod(n\\,${nthFrame}))`;
    estimatedMaxNumFiles = Math.round(segmentsNumFrames / nthFrame);
  }
  if (captureChoice === 'selectScene') {
    const { value } = await getSwal().Swal.fire({
      title: i18n.t('Frames where the picture changes'),
      input: 'text',
      text: i18n.t('How big a change, from 0 to 1? Between 0.3 and 0.5 works for most videos.'),
      inputValue: '0.4',
      showCancelButton: true,
    });
    if (value == null) return undefined;
    const minSceneChange = parseFloat(value);
    if (Number.isNaN(minSceneChange) || minSceneChange <= 0 || minSceneChange >= 1) return undefined;

    filter = `select=gt(scene\\,${minSceneChange})`;
    // we don't know estimatedMaxNumFiles here
  }
  // else everyFrame

  estimatedMaxNumFiles += 1; // just to be sure

  if (estimatedMaxNumFiles > 1000) {
    const { isConfirmed } = await getSwal().Swal.fire({
      icon: 'warning',
      text: i18n.t('This can save up to {{count}} images.', { count: estimatedMaxNumFiles }),
      showCancelButton: true,
      confirmButtonText: i18n.t('Continue'),
    });
    if (!isConfirmed) return undefined;
  }

  return { filter, estimatedMaxNumFiles };
}
