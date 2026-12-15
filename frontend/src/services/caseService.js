import {list,save} from './client.js';
export const get =  (caseId, source) => list('cases', caseId, source);
export const put =  (row, source) => save('cases', row, source);
