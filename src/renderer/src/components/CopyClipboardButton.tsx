import type { ReactNode } from 'react';
import { memo, useCallback } from 'react';
import { FaClipboard } from 'react-icons/fa';
import type { MotionStyle } from 'motion/react';
import { motion, useAnimation } from 'motion/react';
import useTranslation from '../hooks/useTranslation';

import mainApi from '../mainApi';

function CopyClipboardButton({ text, style, children }: {
  text: string,
  style?: MotionStyle,
  children?: (p: { onClick: () => void }) => ReactNode,
}) {
  const { t } = useTranslation();

  const animation = useAnimation();

  const onClick = useCallback(() => {
    mainApi.writeClipboardText(text).catch((err: unknown) => console.error('Could not copy to the clipboard', err));
    animation.start({
      scale: [1, 1.5, 1],
      transition: { duration: 0.2 },
    });
  }, [animation, text]);

  return (
    <motion.span animate={animation} style={{ display: 'inline-block', cursor: 'pointer', ...style }}>
      {children != null ? children({ onClick }) : <FaClipboard data-tip={t('Copy to clipboard')} aria-label={t('Copy to clipboard')} role="button" onClick={onClick} />}
    </motion.span>
  );
}

export default memo(CopyClipboardButton);
