import {list,save} from './client.js';
export const get =  (caseId, source) => list('evidence', caseId, source);
export const put =  (row, source) => save('evidence', row, source);
