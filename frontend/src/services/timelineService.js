import { list } from './client.js';
import { evidencePage } from './live.js';
export async function getTimeline(caseId, source){
 if (source.mode === 'live') return (await evidencePage(source, caseId, {order:'asc', limit:200}, '/timeline')).items;
 return caseId?(await list('evidence', caseId, source)).sort((a,b)=>a.timestamp.localeCompare(b.timestamp)):[];
}
