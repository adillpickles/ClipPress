import type { InputHTMLAttributes } from 'react';
import { forwardRef } from 'react';

import styles from './Slider.module.css';

export type SliderProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'type'>;

/** The app's slider, in ClipPress blue: a clip's volume, Settings' image quality. */
// eslint-disable-next-line react/display-name
const Slider = forwardRef<HTMLInputElement, SliderProps>(({ className, ...props }, ref) => (
  // eslint-disable-next-line react/jsx-props-no-spreading
  <input ref={ref} type="range" className={[styles['slider'], ...(className != null ? [className] : [])].join(' ')} {...props} />
));

export default Slider;
