import { version } from '../package.json';

/** The release this build came from. `npm version` changes it in package.json, the only place it is written. */
export const VERSION: string = version;
