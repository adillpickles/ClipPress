import { createContext, isValidElement, useContext, useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';

import { createValueStore } from '../valueStore';
import type { ValueStore } from '../valueStore';

/** What the Settings search box holds: rows that don't match it hide (an empty query shows everything). */
export type SettingsSearch = Pick<ValueStore<string>, 'get' | 'subscribe'>;

/** Always the same one while a search is on, so a letter typed draws nothing by itself (see useSettingsSearch). */
export const SettingsSearchContext = createContext<SettingsSearch>(createValueStore(''));

/**
 * Something worked out from the search, for what shows it: drawn again only when that changes, not for every letter.
 * It has to be a primitive.
 */
export function useSettingsSearch<T extends string | number | boolean>(select: (query: string) => T) {
  const search = useContext(SettingsSearchContext);
  return useSyncExternalStore(search.subscribe, () => select(search.get()));
}

/** Two searches as one (the Shortcuts tab's own inside the settings'): both have to match. */
export const combineSearches = (a: SettingsSearch, b: SettingsSearch): SettingsSearch => ({
  get: () => [a.get(), b.get()].filter(Boolean).join(' '),
  subscribe: (listener) => {
    const leave = [a.subscribe(listener), b.subscribe(listener)];
    return () => leave.forEach((fn) => fn());
  },
});

/** The heading of the group a setting sits under ("Snapshots"), which finds it too. */
export const SettingsGroupContext = createContext<string | undefined>(undefined);

export const useSettingsGroup = () => useContext(SettingsGroupContext);

/** The words in a setting's name, description or details (React nodes), for searching. */
export function getNodeText(node: ReactNode): string {
  if (node == null || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map((child) => getNodeText(child)).join(' ');
  if (isValidElement<{ children?: ReactNode }>(node)) return getNodeText(node.props.children);
  return '';
}

const getQueryWords = (query: string) => query.toLocaleLowerCase().split(/\s+/).filter(Boolean);

/** Every word of the query is somewhere in the text (in any order, any case), the way settings searches usually work. */
export function matchesSearch(query: string, ...texts: ReactNode[]) {
  const words = getQueryWords(query);
  if (words.length === 0) return true;
  const text = texts.map((t) => getNodeText(t)).join(' ').toLocaleLowerCase();
  return words.every((word) => text.includes(word));
}

export interface SearchableSetting {
  label: ReactNode,
  description?: ReactNode,
  details?: ReactNode,
  keywords?: string | undefined,
  /** The heading it sits under, if any. */
  group?: string | undefined,
}

/** A setting is found by its name, its explanation, its extra words or its group's heading. */
export const settingMatchesSearch = (query: string, { label, description, details, keywords, group }: SearchableSetting) => matchesSearch(query, label, description, details, keywords, group);

/** Found by its explanation, which its name doesn't show: its "i" lights up. Its group's heading shows by itself. */
export const isFoundInHelp = (query: string, { label, description, details }: SearchableSetting) => (description != null || details != null)
  && query.trim() !== '' && !matchesSearch(query, label) && matchesSearch(query, label, description, details);

/** Where each word of the query first appears in a text, in order and merged, for highlighting it. */
export function findSearchMatches(text: string, query: string) {
  const lower = text.toLocaleLowerCase();
  const ranges = getQueryWords(query).flatMap((word) => {
    const at = lower.indexOf(word);
    return at !== -1 ? [[at, at + word.length] as [number, number]] : [];
  });
  ranges.sort((a, b) => a[0] - b[0]);
  const merged: [number, number][] = [];
  for (const range of ranges) {
    const last = merged.at(-1);
    if (last != null && range[0] <= last[1]) last[1] = Math.max(last[1], range[1]);
    else merged.push([...range]);
  }
  return merged;
}
