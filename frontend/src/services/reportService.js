import {list,save} from './client.js';
export const get =  (caseId, source) => list('reports', caseId, source);
export const put =  (row, source) => save('reports', row, source);
