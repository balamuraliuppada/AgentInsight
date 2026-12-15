import {list,save} from './client.js';
export const get =  (caseId, source) => list('users', caseId, source);
export const put =  (row, source) => save('users', row, source);
