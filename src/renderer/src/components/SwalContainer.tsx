import { memo } from 'react';
import type { HTMLAttributes } from 'react';
import { swalContainerWrapperId } from '../swal';

function SwalContainer({ darkMode, ...props }: HTMLAttributes<HTMLDivElement> & { darkMode: boolean }) {
  return (
    <div
      id={swalContainerWrapperId}
      className={darkMode ? 'dark-theme' : 'light-theme'}
      // eslint-disable-next-line react/jsx-props-no-spreading
      {...props}
    />
  );
}

export default memo(SwalContainer);
