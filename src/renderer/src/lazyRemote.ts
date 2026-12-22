/**
 * The functions of one of the main process's objects, which is only asked for when the first of them is called: getting
 * it stops the page until the main process answers.
 */
export default function lazyRemote<T extends object>(getObject: () => T): T {
  let object: T | undefined;
  return new Proxy({} as T, {
    get: (_target, key) => (...args: unknown[]) => {
      object ??= getObject();
      return (object[key as keyof T] as (...a: unknown[]) => unknown)(...args);
    },
  });
}
