import { demSource } from './dem/source';
import { eptSource } from './ept/source';
import type { RemoteSource } from './types';

/** Each entry gets a row under "Remote layers". */
export const remoteSources: RemoteSource<object>[] = [demSource, eptSource];
