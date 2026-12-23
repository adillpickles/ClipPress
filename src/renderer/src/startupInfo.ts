/**
 * What the page needs from the main process to start, fetched by the preload in one message (getStartupInfo in
 * main/index.ts): asking for each value through @electron/remote stopped the page 46 times before its first picture.
 * As it was when the page loaded.
 */
const { startupInfo } = window;

export default startupInfo;
