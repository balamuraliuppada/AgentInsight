import {useState} from 'react';
import {Button,Form} from 'react-bootstrap';
import {FileCheck,Plus,Printer,Save} from 'lucide-react';
import toast from 'react-hot-toast';
import {Link,useSearchParams} from 'react-router-dom';
import {Confirm,DataTable,Dialog,Empty,EvidenceLink,Heading,Panel,SearchBox,Select,Status,dateTime,useDebounce} from '../components/UI.jsx';
import {useUnsavedChanges} from '../context/DataMode.jsx';
import {useWorkspace} from '../context/Workspace.jsx';
import {casePath,evidencePage,record as liveRecord} from '../services/live.js';
import {isAborted,uid} from '../services/client.js';
const validation=['Supported','Partially Supported','Insufficient Evidence','Pending Human Review','Investigator Verified','Rejected'];
export function Findings(){const {caseId}=useWorkspace();return <FindingsView key={caseId}/>;}
function FindingsView(){
 const {caseId,scoped,write,user,demo,source}=useWorkspace(),[query,setQuery]=useState(''),[status,setStatus]=useState(''),[edit,setEdit]=useState(null),[initialEdit,setInitialEdit]=useState(null),[decision,setDecision]=useState('');
 const text=useDebounce(query).toLowerCase(),records=scoped('evidence'),findings=scoped('findings');
 const rows=findings.filter(f=>(f.id+' '+f.title+' '+f.description).toLowerCase().includes(text)&&(!status||f.status===status));
 const canCreate=user.role!=='Reviewer',canReview=user.role!=='Investigator';
 const statuses=demo?validation:['Draft','Pending Human Review','Investigator Verified','Rejected'];
 const existingEdit=edit&&findings.some(row=>row.id===edit.id);
 const canEdit=canCreate&&(demo||!existingEdit||['Draft','Rejected'].includes(edit.status));
 const [evidenceQuery,setEvidenceQuery]=useState(''),[matches,setMatches]=useState([]);
 async function open(row){
  if(demo){start(row);return;}
  try{start(liveRecord('findings',await source.request('GET',casePath(caseId,'/findings/'+row.id))));}
  catch(err){if(!isAborted(err))toast.error(err.message);}
 }
 async function searchEvidence(){
  try{setMatches((await evidencePage(source,caseId,{q:evidenceQuery||undefined,limit:20})).items);}
  catch(err){if(!isAborted(err))toast.error(err.message);}
 }
 async function submitFinding(){
  try{await write('findings',{...edit,workflow:'submit'});setEdit(null);toast.success('Finding submitted');}
  catch(err){if(!isAborted(err))toast.error(err.message);}
 }
 useUnsavedChanges(edit!==null&&JSON.stringify(edit)!==initialEdit);
 function start(record){const draft=record??{id:uid('F'),caseId,title:'',description:'',evidenceIds:[],source:'Investigator',status:demo?'Pending Human Review':'Draft',notes:'',created:new Date().toISOString(),history:[]};setEdit(draft);setInitialEdit(JSON.stringify(draft));}
 function patch(key,value){setEdit(previous=>({...previous,[key]:value}));}
 async function persist(next){
  const existing=findings.find(f=>f.id===next.id);
  const changed=existing&&(existing.title!==next.title||existing.description!==next.description||existing.evidenceIds.join(',')!==next.evidenceIds.join(','));
  if(changed&&!decision&&existing.status==='Investigator Verified')next={...next,status:'Pending Human Review',history:[...next.history,{status:'Pending Human Review',time:new Date().toISOString(),user:user.name}]};
  try{await write('findings',!demo&&decision?{...next,workflow:decision==='Rejected'?'reject':'approve'}:next,'Finding '+(decision?'reviewed':'saved'));toast.success('Finding saved');setEdit(null);}catch(err){if (!isAborted(err)) toast.error(err.message);}finally{setDecision('');}}
 return <><Heading title="Findings" description="Record evidence-backed observations and manage human review.">{canCreate&&<Button disabled={!caseId} onClick={()=>start()}><Plus size={15}/> Create finding</Button>}</Heading><div className="toolbar filterbar"><SearchBox value={query} onChange={setQuery} placeholder="Search findings…"/><Select label="All validation statuses" options={statuses} value={status} onChange={setStatus}/></div><Panel><DataTable rows={rows} onRow={open} columns={[{key:'title',label:'Finding',sort:true},{key:'id',label:'Finding ID'},{key:'source',label:'Source'},{key:'evidenceIds',label:'Evidence',render:r=>r.evidenceIds.length},{key:'status',label:'Validation',render:r=><Status>{r.status}</Status>},{key:'created',label:'Created',sort:true,render:r=>dateTime(r.created)}]}/></Panel>
 {edit&&<Dialog title={edit.title||'Create finding'} onClose={()=>setEdit(null)}><Form className="stack" onSubmit={e=>{e.preventDefault();persist(edit);}}><Form.Group controlId="reports-field-1"><Form.Label>Title</Form.Label><Form.Control required readOnly={!canEdit||(!demo&&existingEdit)} value={edit.title} onChange={e=>patch('title',e.target.value)}/></Form.Group><Form.Group controlId="reports-field-2"><Form.Label>Description</Form.Label><Form.Control as="textarea" rows={3} required readOnly={!canEdit||(!demo&&existingEdit)} value={edit.description} onChange={e=>patch('description',e.target.value)}/></Form.Group><Form.Group controlId="reports-field-3"><Form.Label>Investigator notes</Form.Label><Form.Control as="textarea" value={edit.notes} onChange={e=>patch('notes',e.target.value)}/></Form.Group><div><Status>{edit.status}</Status> <small>{edit.source}</small></div>
 <div className="toolbar">{edit.evidenceIds.map(id=><span className="message p-1" key={id}><EvidenceLink id={id}/>{canCreate&&<button aria-label={'Detach '+id} className="plain px-1 py-0" type="button" onClick={()=>patch('evidenceIds',edit.evidenceIds.filter(ref=>ref!==id))}>×</button>}</span>)}</div>
 {!demo&&canEdit&&<div className="toolbar"><SearchBox value={evidenceQuery} onChange={setEvidenceQuery} placeholder="Find supporting evidence"/><Button type="button" onClick={searchEvidence}>Search evidence</Button></div>}
 {canEdit&&<Select label="Attach supporting evidence" value="" options={(demo?records:matches).filter(r=>!edit.evidenceIds.includes(r.id)).map(r=>({value:r.id,label:r.id+' · '+r.content.slice(0,48)}))} onChange={id=>{if(id)patch('evidenceIds',[...edit.evidenceIds,id]);}}/>}
 {edit.history.length>0&&<div><h3>Review history</h3>{edit.history.map(h=><small className="d-block" key={h.time}>{h.status} · {h.user} · {dateTime(h.time)}</small>)}</div>}
 <div className="toolbar">{canEdit&&<Button type="submit">Save finding</Button>}{!demo&&canEdit&&existingEdit&&edit.status==='Draft'&&<Button type="button" variant="outline-secondary" disabled={!edit.evidenceIds.length||JSON.stringify(edit)!==initialEdit} onClick={submitFinding}>Submit for review</Button>}{canReview&&existingEdit&&(demo||(edit.status==='Pending Human Review'&&edit.authorId!==user.id))&&<><Button variant="outline-secondary" disabled={!edit.evidenceIds.length} onClick={()=>setDecision('Investigator Verified')}>Approve</Button><Button variant="outline-danger" onClick={()=>setDecision('Rejected')}>Reject</Button></>}</div></Form></Dialog>}
 {decision&&<Confirm title="Confirm review decision" onClose={()=>setDecision('')} onConfirm={()=>persist({...edit,status:decision,history:[...edit.history,{status:decision,time:new Date().toISOString(),user:user.name}]})}>Set this finding to {decision}?</Confirm>}</>;
}
const sections=['Case information','Investigation objective','Evidence inventory','Investigation methodology','Key findings','Supporting evidence references','Timeline summary','Relationship analysis','Investigator notes','Limitations','Review status'];
function Document({report}){
 const {demo}=useWorkspace();
 return <article className="panel report-document">{demo&&<div className="notice">Synthetic demonstration report</div>}<h2 className="fs-4 mb-2">{report.title}</h2><small>{report.caseTitle} · {report.caseId}</small>{report.sections.map(section=><section key={section}><h3>{section}</h3><p>{report.contents[section]||'No entries selected for this section.'}</p></section>)}{report.chart?.length>0&&<section><h3>Selected evidence by type</h3>{report.chart.map(([type,count])=><div className="entity-line" key={type}><span>{type}</span><span>{'■'.repeat(Math.min(count,25))} {count}</span></div>)}</section>}</article>;
}
export function Builder(){const {caseId,demo}=useWorkspace();return demo?<ReportBuilder key={caseId}/>:<LiveReportBuilder key={caseId}/>;}
function LiveReportBuilder(){
 const {caseId,activeCase,user,write}=useWorkspace();
 const [title,setTitle]=useState(''),[report,setReport]=useState(null),[busy,setBusy]=useState(false);
 useUnsavedChanges(busy||Boolean(title&&!report));
 async function generate(event){
  event.preventDefault();
  setBusy(true);
  try{setReport({...await write('reports',{caseId,title,status:'Generated'}),caseTitle:activeCase.title});}
  catch(err){if(!isAborted(err))toast.error(err.message);}
  finally{setBusy(false);}
 }
 if(!caseId)return <Empty label="Select an available case to build a report."/>;
 return <><Heading title="Report Builder" description="Generate a report from verified case findings.">
 {report&&<Button variant="outline-secondary" onClick={()=>window.print()}><Printer size={15}/> Print / PDF</Button>}
 </Heading>{user.role!=='Reviewer'&&<Panel className="report-controls"><Form className="stack" onSubmit={generate}>
 <Form.Group controlId="live-report-title"><Form.Label>Report title</Form.Label><Form.Control required maxLength={256} value={title} onChange={e=>setTitle(e.target.value)}/></Form.Group>
 <Button type="submit" disabled={busy||!title.trim()}>Generate report</Button></Form></Panel>}
 {report&&<Document report={report}/>}</>;
}
function ReportBuilder(){
 const {caseId,activeCase,scoped,write,user,demo}=useWorkspace(),[params]=useSearchParams();
 const saved=scoped('reports').find(r=>r.id===params.get('draft')&&r.status==='Draft');
 const findings=scoped('findings').filter(f=>f.status==='Investigator Verified'),records=scoped('evidence');
 const [title,setTitle]=useState(saved?.title??'Digital Evidence Analysis Report'),[objective,setObjective]=useState(saved?.contents['Investigation objective']??''),[notes,setNotes]=useState(saved?.contents['Investigator notes']??''),[method,setMethod]=useState(saved?.contents['Investigation methodology']??(demo?'Case-scoped review of synthetic extracted records and their source references.':'Case-scoped review of evidence and source references.')),[selected,setSelected]=useState(saved?.sections??sections),[picked,setPicked]=useState(saved?.findingIds??[]),[extra,setExtra]=useState(saved?.evidenceIds??[]),[chart,setChart]=useState(!!saved?.chart?.length),[draftId,setDraftId]=useState(saved?.id),[busy,setBusy]=useState(false);
 const draftState=JSON.stringify([title,objective,notes,method,selected,picked,extra,chart]);
 const [savedState,setSavedState]=useState(draftState);
 useUnsavedChanges(busy||draftState!==savedState);
 const included=findings.filter(f=>picked.includes(f.id)),ids=[...new Set([...extra,...included.flatMap(f=>f.evidenceIds)])],items=records.filter(r=>ids.includes(r.id)),dates=items.map(r=>r.timestamp).sort();
 const report={caseId,caseTitle:activeCase?.title,title,sections:selected,findingIds:picked,evidenceIds:extra,chart:chart?Object.entries(items.reduce((acc,row)=>({...acc,[row.type]:(acc[row.type]??0)+1}),{})):[],contents:{
  'Case information':[activeCase?.category,activeCase?.description].filter(Boolean).join('\n'),'Investigation objective':objective,'Evidence inventory':items.map(r=>r.type+' · '+r.sourceFile).join('\n'),'Investigation methodology':method,'Key findings':included.map(f=>f.title+' — '+f.description+' ('+f.evidenceIds.join(', ')+')').join('\n'),'Supporting evidence references':items.map(r=>r.id+' · '+r.originalRecordId+' · '+r.sourceFile).join('\n'),'Timeline summary':dates.length?dateTime(dates[0])+' to '+dateTime(dates.at(-1)):'','Relationship analysis':items.map(r=>r.id+' · '+r.participants.join(' / ')).join('\n'),'Investigator notes':notes,'Limitations':demo?'Synthetic records and simulated processing. This report is for demonstration and has no legal certification.':'','Review status':included.length+' investigator-verified findings included.'
 }};
 async function store(status){if(!caseId||!title.trim())return;setBusy(true);try{const id=status==='Draft'?(draftId??uid('RPT')):uid('RPT');await write('reports',{...report,id,status,created:new Date().toISOString(),author:user.name},'Report '+status.toLowerCase());if(status==='Draft')setDraftId(id);setSavedState(draftState);toast.success(status==='Draft'?'Draft saved':'Report generated');}catch(err){if (!isAborted(err)) toast.error(err.message);}finally{setBusy(false);}}
 if(!caseId)return <Empty label="Select an available case to build a report."/>;
 return <><Heading title="Report Builder" description="Assemble case evidence and verified findings into a printable report."><Button variant="outline-secondary" disabled={busy||!title.trim()} onClick={()=>store('Draft')}><Save size={15}/> Save draft</Button><Button disabled={busy||!title.trim()} onClick={()=>store('Generated')}><FileCheck size={15}/> Generate report</Button><Button variant="outline-secondary" onClick={()=>window.print()}><Printer size={15}/> Print / PDF</Button></Heading><div className="split"><Panel title="Report configuration" className="report-controls"><Form className="stack"><Form.Group controlId="reports-field-4"><Form.Label>Report title</Form.Label><Form.Control value={title} onChange={e=>setTitle(e.target.value)}/></Form.Group><Form.Group controlId="reports-field-5"><Form.Label>Investigation objective</Form.Label><Form.Control as="textarea" value={objective} onChange={e=>setObjective(e.target.value)}/></Form.Group><Form.Group controlId="reports-field-6"><Form.Label>Methodology</Form.Label><Form.Control as="textarea" value={method} onChange={e=>setMethod(e.target.value)}/></Form.Group><Form.Group controlId="reports-field-7"><Form.Label>Investigator notes</Form.Label><Form.Control as="textarea" value={notes} onChange={e=>setNotes(e.target.value)}/></Form.Group><fieldset><legend>Report sections</legend>{sections.map(s=><Form.Check key={s} aria-label={s} label={s} checked={selected.includes(s)} onChange={e=>setSelected(e.target.checked?sections.filter(section=>section===s||selected.includes(section)):selected.filter(section=>section!==s))}/>)}</fieldset><fieldset><legend>Verified findings</legend>{findings.length?findings.map(f=><Form.Check key={f.id} aria-label={f.title} label={f.title} checked={picked.includes(f.id)} onChange={e=>setPicked(e.target.checked?[...picked,f.id]:picked.filter(id=>id!==f.id))}/>):<small>No verified findings.</small>}</fieldset><Select label="Include an evidence record" value="" options={records.filter(r=>!extra.includes(r.id)).map(r=>({value:r.id,label:r.id+' · '+r.type}))} onChange={id=>{if(id)setExtra([...extra,id]);}}/><div className="toolbar">{extra.map(id=><button type="button" className="btn btn-outline-secondary" key={id} onClick={()=>setExtra(extra.filter(r=>r!==id))}>{id} ×</button>)}</div><Form.Check type="switch" aria-label="Include evidence chart" label="Include evidence chart" checked={chart} onChange={e=>setChart(e.target.checked)}/></Form></Panel><Document report={report}/></div></>;
}
export function Reports(){const {caseId}=useWorkspace();return <ReportHistory key={caseId}/>;}
function ReportHistory(){
 const {scoped}=useWorkspace(),[selected,setSelected]=useState(null);
 return <><Heading title="Generated Reports" description="Review generated reports and continue saved drafts."><Link className="btn btn-primary" to="/reports/build"><Plus size={15}/> Build report</Link></Heading><Panel className="report-controls"><DataTable rows={scoped('reports')} onRow={setSelected} columns={[{key:'title',label:'Report title'},{key:'author',label:'Author'},{key:'status',label:'Status',render:r=><Status>{r.status}</Status>},{key:'created',label:'Saved date',render:r=>dateTime(r.created)},{key:'edit',label:'Action',render:r=>r.status==='Draft'?<Link onClick={e=>e.stopPropagation()} to={'/reports/build?draft='+r.id}>Continue draft</Link>:null}]}/></Panel>{selected&&<div className="mt-3"><Button className="no-print mb-2" variant="outline-secondary" onClick={()=>window.print()}><Printer size={15}/> Print / PDF</Button><Document report={selected}/></div>}</>;
}
