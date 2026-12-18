import { demSource } from './dem/source';
import { eptSource } from './ept/source';
import type { RemoteSource } from '@data-exp-lab/remote';

/** Each entry gets a row under "Remote layers". */
export const remoteSources: RemoteSource<object>[] = [demSource, eptSource];
