import { list } from './client.js';
export async function getTimeline(caseId, source){
 if (source.mode === 'live') return source.rows('/timeline', { caseId });
 return caseId?(await list('evidence', caseId, source)).sort((a,b)=>a.timestamp.localeCompare(b.timestamp)):[];
}
