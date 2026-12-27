import type { Language } from './i18n';
import { HINDI } from './explorer-hindi';

/**
 * The words of the Explore and Lifecycle screens in the language chosen (Sunny, 25 Dec). They are written in English
 * where they are used, and the English is the key: `say('{n} days', { n: 3 })`. What people typed (names, items,
 * remarks) is never translated. Files are in English: the PDF's font has no Hindi letters.
 */
export type Say = (english: string, fill?: Record<string, string | number>) => string;

const filled = (words: string, fill: Record<string, string | number> | undefined) => (fill ? words.replace(/\{(\w+)\}/g, (whole, name: string) => String(fill[name] ?? whole)) : words);

export const inEnglish: Say = (english, fill) => filled(english, fill);
/** The words of one list of Hindi; other screens keep a list of their own (store-purchase-hindi.ts). */
export const sayFrom = (hindi: Record<string, string>, language: Language): Say => (language === 'hi' ? (english, fill) => filled(hindi[english] ?? english, fill) : inEnglish);
export const sayIn = (language: Language): Say => sayFrom(HINDI, language);

/** "3 days", "1 day". */
export const daysSaid = (say: Say, n: number) => say(n === 1 ? '{n} day' : '{n} days', { n: n.toLocaleString('en-IN') });
/** "12 purchase orders". */
export const countSaid = (say: Say, n: number, [one, many]: readonly [string, string]) => `${n.toLocaleString('en-IN')} ${say(n === 1 ? one : many)}`;
