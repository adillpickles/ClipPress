import { FiX } from 'react-icons/fi';
import type { DetailedHTMLProps, ButtonHTMLAttributes } from 'react';
import useTranslation from '../hooks/useTranslation';

import styles from './CloseButton.module.css';


export default function CloseButton({ type = 'button', ...props }: DetailedHTMLProps<ButtonHTMLAttributes<HTMLButtonElement>, HTMLButtonElement>) {
  const { t } = useTranslation();

  return (
    // eslint-disable-next-line react/jsx-props-no-spreading, react/button-has-type
    <button type={type} className={styles['close-button']} title={t('Close')} aria-label={t('Close')} {...props}>
      <FiX size={18} />
    </button>
  );
}
