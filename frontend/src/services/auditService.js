import {list,save} from './client.js';
export const get =  (caseId, source) => list('audits', caseId, source);
export const put =  (row, source) => save('audits', row, source);
