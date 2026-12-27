import type { AtsProvider, SourceAdapter } from '../types.js';
import { greenhouse } from './greenhouse.js';
import { lever } from './lever.js';

export const ADAPTERS: Record<AtsProvider, SourceAdapter> = { GREENHOUSE: greenhouse, LEVER: lever };
