import { list } from './client.js';
import {evidencePage, liveList} from './live.js';
export async function getEntity(caseId, entity, source) {
 const path = '/participants/'+encodeURIComponent(entity.id)+'/communications';
 const page = entity.type === 'Person'
  ? await evidencePage(source, caseId, {limit:50}, path)
  : await evidencePage(source, caseId, {limit:50, device_id:entity.id});
 return {...entity, count:page.total, records:page.items};
}
export async function getEntities(caseId, source){
 if (source.mode === 'live') {
  const [people, devices] = await Promise.all([
   liveList(source.request, 'participants', caseId), liveList(source.request, 'devices', caseId),
  ]);
  return [...people.map(row => ({...row,type:'Person',records:[]})),
   ...devices.map(row => ({...row,type:'Device',records:[]}))];
 }
 if(!caseId)return [];
 const entities=new Map();
 function add(name,type,row){
  const id=type+'-'+name;
  if(!entities.has(id))entities.set(id,{id,name,type,records:[]});
  entities.get(id).records.push(row);
 }
 for(const row of await list('evidence', caseId, source)){
  row.participants.forEach(p=>add(p,'Person',row));
  add(row.deviceId,'Device',row);
  add(row.timestamp.slice(0,10),'Date',row);
  if(row.type==='Location Records')add(row.content,'Location',row);
  if(row.type==='Browser History')add(row.content,'URL',row);
  if(row.metadata.sender)add(row.metadata.sender,'Email address',row);
  if(row.metadata.organization)add(row.metadata.organization,'Organization',row);
  for(const {number} of row.metadata.phoneEntries??[])add(number,'Phone number',row);
  for(const account of row.content.match(/AC-\d+/g)??[])add(account,'Account',row);
 }
 return [...entities.values()];
}
