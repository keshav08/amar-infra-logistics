'use client';

import { useLanguage } from '@/context/LanguageContext';
import { sayIn, type Say } from '@/lib/explorer-words';

export const useSay = (): Say => sayIn(useLanguage().language);
