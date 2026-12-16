import type { HTMLAttributes } from 'react';
import { useMemo } from 'react';
import { FaMouse } from 'react-icons/fa';

import { useAppContext } from '../contexts';
import { getKeyDisplayName, isMouseInput } from '../util/keyNames';
import styles from './Kbd.module.css';


export default function Kbd({ code, ...props }: { code: string } & HTMLAttributes<HTMLElement>) {
  const { keyboardLayoutMap } = useAppContext();

  // Keycaps show letters in capitals.
  const keyName = useMemo(() => {
    if (keyboardLayoutMap == null) return undefined;
    const name = getKeyDisplayName(code, keyboardLayoutMap);
    return name.length === 1 ? name.toUpperCase() : name;
  }, [code, keyboardLayoutMap]);

  // The wheel or a drag in a mouse shortcut: a cap of its own, with the mouse on it (and named in the language in use).
  if (isMouseInput(code)) {
    return (
      // eslint-disable-next-line react/jsx-props-no-spreading
      <kbd {...props}><FaMouse className={styles['mouse']} aria-hidden />{getKeyDisplayName(code, undefined)}</kbd>
    );
  }

  if (keyName == null) { // not yet loaded keyboard map
    return null;
  }

  return (
    // eslint-disable-next-line react/jsx-props-no-spreading
    <kbd {...props}>{keyName}</kbd>
  );
}
