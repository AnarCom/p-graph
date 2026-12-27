import asyncio,aiohttp,json,time,pathlib,argparse,hashlib,random,statistics,datetime
ROOT=pathlib.Path(__file__).parent
TERMINAL={'Succeeded','Failed','Error','Cancelled','Omitted'}
def stamp():return datetime.datetime.now(datetime.timezone.utc).isoformat()
class Bench:
 def __init__(self,url,out):
  self.url=url.rstrip('/');self.out=pathlib.Path(out);self.out.mkdir(parents=True,exist_ok=True)
  self.files={};self.phase='setup';self.runs=[];self.pipelines={};self.artifacts=[];self.done=False;self.terminal_grace=20
 def emit(self,file,row):
  if file not in self.files:self.files[file]=(self.out/(file+'.jsonl')).open('a',buffering=1)
  self.files[file].write(json.dumps(row,separators=(',',':'))+'\n')
 async def request(self,method,path,*,body=None,data=None,label=None,planned=None):
  t=time.time();start=time.perf_counter();status=0;raw=b'';err=None;ttfb=None
  try:
   async with self.http.request(method,self.url+path,json=body,data=data) as resp:
    status=resp.status;ttfb=(time.perf_counter()-start)*1000;raw=await resp.read()
   if status>=400:err=raw.decode(errors='replace')[:250]
  except Exception as e:err=type(e).__name__+': '+str(e)[:160]
  ms=(time.perf_counter()-start)*1000
  self.emit('http',{'phase':self.phase,'label':label or method+' '+path,'method':method,'path':path,'start':t,'planned':planned,'dispatch_lag_ms':max(0,(t-planned)*1000) if planned else 0,'status':status,'bytes':len(raw),'ttfb_ms':ttfb,'latency_ms':ms,'scheduled_latency_ms':(time.time()-planned)*1000 if planned else ms,'error':err})
  if err:raise RuntimeError(f'{method} {path}: {status} {err}')
  try:return json.loads(raw)
  except (ValueError,UnicodeDecodeError):return raw
 async def upload(self,size):
  rng=random.Random(42);block=rng.randbytes(min(size,1<<20));data=(block*((size+len(block)-1)//len(block)))[:size]
  form=aiohttp.FormData();form.add_field('file',data,filename=f'baseline-{size}.bin',content_type='application/octet-stream')
  result=await self.request('POST','/artifacts',data=form,label='artifact_upload_'+str(size));self.artifacts.append(result['artifactId'])
  return result['artifactId'],hashlib.sha256(data).hexdigest()
 async def prepare(self,name,n=1,sleep=.05,wide=False,size=None,fail=False,cpu=False):
  p=await self.request('POST','/pipelines',body={'name':'baseline919b-'+name},label='pipeline_create');pid=p['pipelineId']
  inp={'name':'file','title':'File','dataType':'artifact.file','minConnections':1,'maxConnections':1}
  out={'name':'out','title':'Out','dataType':'artifact.file'}
  nodes=[{'id':'input','type':'builtin.file-input','typeVersion':1,'config':{'inputName':'source'}}]
  edges=[]
  for i in range(n):
   nodes.append({'id':f'n{i}','type':'builtin.python','typeVersion':1,'config':{'pythonVersion':'3.12','requirements':[]},'inputs':[inp],'outputs':[out]})
   edges.append({'id':f'e{i}','source':{'nodeId':'input' if i==0 or wide else f'n{i-1}','port':'file' if i==0 or wide else 'out'},'target':{'nodeId':f'n{i}','port':'file'}})
  endports=[]
  for i in (range(n) if wide else [n-1]):
   port=f'result{i}' if wide else 'result';endports.append({**inp,'name':port})
   edges.append({'id':f'end{i}','source':{'nodeId':f'n{i}','port':'out'},'target':{'nodeId':'end','port':port}})
  nodes.append({'id':'end','type':'builtin.end','typeVersion':1,'config':{},'inputs':endports})
  definition={'schemaVersion':'0.1','nodeCatalogVersion':'0.1','inputs':{'source':{'type':'artifact.file','required':True,'title':'source'}},'nodes':nodes,'edges':edges}
  await self.request('PUT',f'/pipelines/{pid}/draft',body={'baseRevision':None,'definition':definition},label='draft_save')
  code="import time, json, pathlib, random, os\nt=time.time()\nprint('BASELINE_START '+json.dumps({'time':t,'pid':os.getpid()}), flush=True)\n"
  if cpu:code+="total=0\nfor i in range(100000):\n    total += i % 7\n"
  code+=f'time.sleep({sleep!r})\n'
  if fail:code+="raise RuntimeError('baseline controlled failure')\n"
  elif size:
   code+=f"block=random.Random(42).randbytes(1048576)\nwith open('/outputs/out','wb') as f:\n    for _ in range({size//(1<<20)}):\n        f.write(block)\n"
  else:code+="pathlib.Path('/outputs/out').write_bytes(pathlib.Path('/inputs/file').read_bytes())\n"
  code+="print('BASELINE_END '+json.dumps({'time':time.time(),'compute_s':time.time()-t}), flush=True)\n"
  for i in range(n):
   form=aiohttp.FormData();form.add_field('file',code.encode(),filename='code.py',content_type='text/plain')
   await self.request('POST',f'/pipelines/{pid}/nodes/n{i}/content',data=form,label='code_upload')
  valid=await self.request('POST',f'/pipelines/{pid}/draft/validate',label='validate')
  if not valid.get('valid'):raise RuntimeError('Invalid generated workload: '+json.dumps(valid))
  rev=await self.request('POST',f'/pipelines/{pid}/draft/publish',label='publish')
  item={'name':name,'pipeline_id':pid,'revision':rev['revision'],'nodes':n,'sleep_s':sleep,'wide':wide,'output_size':size,'controlled_failure':fail,'cpu_loop':cpu,'definition':definition,'code':code}
  self.pipelines[name]=item;(self.out/'workloads.json').write_text(json.dumps(self.pipelines,indent=2))
  return item
 async def stream(self,row,kind):
  path=f"/runs/{row['run_id']}/{kind}";t=time.time()
  try:
   async with self.http.ws_connect(self.url.replace('http','ws',1)+path,timeout=10,origin='http://localhost:5173') as ws:
    row[kind+'_connect_ms']=(time.time()-t)*1000
    while True:
     grace=max(.001,row['run_terminal_at']+self.terminal_grace-time.time()) if self.terminal_grace and kind=='status' and 'run_terminal_at' in row else None
     try:msg=await asyncio.wait_for(ws.receive(),timeout=grace)
     except asyncio.TimeoutError:
      row['ui_terminal_timeout']=True;row['observer_grace_s']=self.terminal_grace;return
     now=time.time()
     if msg.type==aiohttp.WSMsgType.TEXT:
      obj=json.loads(msg.data);self.emit('events',{'phase':row['phase'],'run_id':row['run_id'],'stream':kind,'received':now,'bytes':len(msg.data.encode()),'payload':obj})
      row[kind+'_frames']=row.get(kind+'_frames',0)+1;row[kind+'_bytes']=row.get(kind+'_bytes',0)+len(msg.data.encode())
      row.setdefault(kind+'_first_message_at',now)
      if kind=='status':
       if obj.get('type')=='error':row['stream_error']=obj;return
       status=obj.get('status');row.setdefault('first_'+str(status),now);row['status']=status;row['last_snapshot']=obj
       if status in TERMINAL:row.setdefault('run_terminal_at',now)
       if status in TERMINAL and all(n.get('status') in TERMINAL for n in obj.get('nodes',[])):
        row['terminal_at']=now;return
     elif msg.type in (aiohttp.WSMsgType.ERROR,aiohttp.WSMsgType.CLOSED):break
  except asyncio.CancelledError:raise
  except Exception as e:row[kind+'_error']=type(e).__name__+': '+str(e)[:180]
 async def start_run(self,workload,planned=None,line=False):
  
  if (ROOT/'STOP_LOAD').exists():raise RuntimeError('Load halted: node memory guard')
  cfg=self.pipelines[workload];before=time.time()
  resp=await self.request('POST',f"/pipelines/{cfg['pipeline_id']}/run",body={'revision':cfg['revision'],'inputs':{'source':self.input_id}},label='run_create',planned=planned)
  row={'phase':self.phase,'workload':workload,'pipeline_id':cfg['pipeline_id'],'run_id':resp['runId'],'request_start':before,'accepted_at':time.time(),'nodes':cfg['nodes'],'status':resp['status'],'planned':planned,'line_observer':line}
  self.runs.append(row);self.emit('accepted',row.copy())
  row['_status_task']=asyncio.create_task(self.stream(row,'status'))
  if line:row['_line_task']=asyncio.create_task(self.stream(row,'lines'))
  return row
 async def finish(self,rows,timeout=240):
  tasks=[r['_status_task'] for r in rows]
  done,pending=await asyncio.wait(tasks,timeout=timeout)
  for task in pending:task.cancel()
  for row in rows:
   if '_line_task' in row:row['_line_task'].cancel()
   if 'terminal_at' in row:row['end_to_end_s']=row['terminal_at']-row['request_start'];row['accepted_to_terminal_s']=row['terminal_at']-row['accepted_at']
   else:row['ui_terminal_timeout']=True
   if row.get('status') in TERMINAL:
    try:
     outputs=await self.request('GET',f"/runs/{row['run_id']}/outputs",label='outputs_summary');row['outputs']=outputs
     for i in range(row['nodes']):
      raw=await self.request('GET',f"/runs/{row['run_id']}/nodes/n{i}/logs",label='node_logs')
      if isinstance(raw,bytes):
       text=raw.decode(errors='replace');self.emit('logs',{'phase':row['phase'],'run_id':row['run_id'],'node_id':f'n{i}','text':text})
       for line in text.splitlines():
        if 'BASELINE_END ' in line:
         try:row.setdefault('compute',[]).append(json.loads(line.split('BASELINE_END ',1)[1]))
         except ValueError:pass
    except Exception as e:row['artifact_or_log_error']=str(e)[:250]
   self.emit('runs',{k:v for k,v in row.items() if not k.startswith('_')})
  print(json.dumps({'phase':self.phase,'runs':len(rows),'terminal':sum('terminal_at' in r for r in rows),'statuses':{x:sum(r['status']==x for r in rows) for x in set(r['status'] for r in rows)}}),flush=True)
  return rows
 async def phase_runs(self,name,sequence,rate,timeout=240):
  self.phase=name;self.emit('phases',{'phase':name,'event':'start','at':time.time(),'rate_rps':rate,'sequence':sequence});start=time.time();tasks=[]
  for i,workload in enumerate(sequence):
   planned=start+i/rate if rate else start
   await asyncio.sleep(max(0,planned-time.time()))
   tasks.append(asyncio.create_task(self.start_run(workload,planned=planned,line=(i%2==0))))
  outcomes=await asyncio.gather(*tasks,return_exceptions=True);rows=[x for x in outcomes if isinstance(x,dict)]
  for error in outcomes:
   if isinstance(error,Exception):self.emit('errors',{'phase':name,'error':str(error),'at':time.time()})
  await self.finish(rows,timeout);self.emit('phases',{'phase':name,'event':'end','at':time.time()});return rows
 async def api_phase(self,rate,duration,anchor):
  self.phase=f'api_read_{rate}rps';self.emit('phases',{'phase':self.phase,'event':'start','at':time.time(),'rate_rps':rate,'duration_s':duration})
  start=time.time();sem=asyncio.Semaphore(32);tasks=[]
  paths=['/node-catalog',f"/pipelines/{anchor['pipeline_id']}/draft",f"/pipelines/{anchor['pipeline_id']}/runs",f"/pipelines/{anchor['pipeline_id']}/revisions/1"]
  async def one(i,planned):
   async with sem:
    try:await self.request('GET',paths[i%len(paths)],label=['catalog','draft_read','run_history','revision_read'][i%len(paths)],planned=planned)
    except Exception:pass
  for i in range(int(rate*duration)):
   at=start+i/rate;await asyncio.sleep(max(0,at-time.time()));tasks.append(asyncio.create_task(one(i,at)))
  await asyncio.gather(*tasks);self.emit('phases',{'phase':self.phase,'event':'end','at':time.time()});print(self.phase,'complete',flush=True)
 async def downloads(self,row,size):
  self.phase='downloads_'+str(size);path=f"/runs/{row['run_id']}/outputs/result"
  for c in [1,4]:
   self.phase=f'download_{size}_concurrency_{c}';self.emit('phases',{'phase':self.phase,'event':'start','at':time.time(),'concurrency':c})
   async def one():
    try:
     data=await self.request('GET',path,label='output_download');self.emit('download_checks',{'phase':self.phase,'size':len(data),'sha256':hashlib.sha256(data).hexdigest(),'expected_size':size})
    except Exception as e:self.emit('errors',{'phase':self.phase,'error':str(e)})
   for _ in range(3):await asyncio.gather(*(one() for _ in range(c)))
   self.emit('phases',{'phase':self.phase,'event':'end','at':time.time()})
 async def cancel_phase(self,node):
  self.phase='cancel_node' if node else 'cancel_run';self.emit('phases',{'phase':self.phase,'event':'start','at':time.time()})
  row=await self.start_run('cancel60',line=True);deadline=time.time()+100
  while time.time()<deadline and not any(n.get('status')=='Running' for n in row.get('last_snapshot',{}).get('nodes',[])):await asyncio.sleep(.2)
  row['cancel_requested_at']=time.time()
  path=f"/runs/{row['run_id']}"+('/nodes/n0/cancel' if node else '/cancel')
  try:row['cancel_response']=await self.request('POST',path,label=self.phase)
  except Exception as e:row['cancel_error']=str(e)
  await self.finish([row],timeout=150);self.emit('phases',{'phase':self.phase,'event':'end','at':time.time()})
 async def main(self,stage):
  self.terminal_grace=0 if stage in ['smoke','main'] else 20
  async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=90),connector=aiohttp.TCPConnector(limit=64)) as self.http:
   if (self.out/'state.json').exists():
    state=json.loads((self.out/'state.json').read_text());self.input_id=state['input_id'];self.artifacts=state['artifacts'];self.pipelines=json.loads((self.out/'workloads.json').read_text())
   else:
    self.input_id,self.input_hash=await self.upload(1024)
    for name,args in [('short',{}),('long',{'sleep':20}),('chain4',{'n':4}),('wide4',{'n':4,'wide':True}),('cpu',{'cpu':True}),('large64',{'size':64<<20}),('cancel60',{'sleep':60}),('failure',{'fail':True})]:await self.prepare(name,**args)
    (self.out/'state.json').write_text(json.dumps({'input_id':self.input_id,'input_hash':self.input_hash,'artifacts':self.artifacts},indent=2))
   if stage=='smoke':await self.phase_runs('smoke',['short'],1,timeout=180);return
   if stage=='main':
    for rate in [10,50,100]:await self.api_phase(rate,15,self.pipelines['short'])
    for name,sequence,rate in [('short',['short']*12,1),('long',['long']*6,1),('mixed',['short','long','short']*6,2),('chain4',['chain4']*3,1),('wide4',['wide4']*3,1),('cpu_trace',['cpu']*4,1),('burst',['short']*20,0)]:await self.phase_runs(name,sequence,rate)
    return
   if stage=='api_stress':
    for rate in [250,500,1000]:await self.api_phase(rate,10,self.pipelines['short'])
    return
   if stage=='matched':
    await self.phase_runs('long_matched',['long']*6,.5)
    await self.phase_runs('mixed_matched',['short','long','short']*6,1.5)
    return
   if stage=='io':
    self.phase='output_verification'
    prior=[json.loads(line) for line in (self.out/'runs.jsonl').open()]
    seen=set()
    for row in prior:
     if row.get('status')!='Succeeded' or row['workload'] in seen or row['workload']=='large64':continue
     seen.add(row['workload']);port='result0' if row['workload']=='wide4' else 'result'
     data=await self.request('GET',f"/runs/{row['run_id']}/outputs/{port}",label='verify_output')
     self.emit('download_checks',{'phase':self.phase,'workload':row['workload'],'size':len(data),'sha256':hashlib.sha256(data).hexdigest(),'expected_sha256':hashlib.sha256(random.Random(42).randbytes(1024)).hexdigest()})
    rows=await self.phase_runs('artifact64',['large64'],1)
    if rows and rows[0]['status']=='Succeeded':await self.downloads(rows[0],64<<20)
    self.phase='uploads'
    for size in [1<<20,16<<20,64<<20]:
     for _ in range(3):await self.upload(size)
    (self.out/'state.json').write_text(json.dumps({'input_id':self.input_id,'artifacts':self.artifacts},indent=2))
    return
   if stage=='uploads':
    for size in [1<<20,16<<20,64<<20]:
     self.phase='upload_'+str(size);self.emit('phases',{'phase':self.phase,'event':'start','at':time.time()})
     for _ in range(3):
      try:await self.upload(size)
      except Exception as e:self.emit('errors',{'phase':self.phase,'error':str(e)})
     self.emit('phases',{'phase':self.phase,'event':'end','at':time.time()})
    return
   if stage=='faults':
    await self.cancel_phase(False);await self.cancel_phase(True);await self.phase_runs('controlled_failure',['failure']*2,1)
if __name__=='__main__':
 p=argparse.ArgumentParser();p.add_argument('--url',default='http://127.0.0.1:18081/api/v1');p.add_argument('--out',default=str(ROOT/'raw'));p.add_argument('--stage',choices=['smoke','main','matched','io','uploads','faults','api_stress'],default='smoke');a=p.parse_args()
 asyncio.run(Bench(a.url,a.out).main(a.stage))
