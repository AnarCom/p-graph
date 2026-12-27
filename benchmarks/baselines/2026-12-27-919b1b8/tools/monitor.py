import json,time,subprocess,pathlib,concurrent.futures,datetime
R=pathlib.Path(__file__).parent;O=R/'raw';O.mkdir(exist_ok=True)
NS='pgraph-baseline-919b';WF='workflow-baseline-919b'
def k(*args):return subprocess.check_output(['kubectl','--context','colima',*args],stderr=subprocess.PIPE,timeout=12).decode()
def sql(query):return json.loads(k('-n',NS,'exec','postgres-0','--','psql','-U','pgraph','-d','pgraph','-At','-c',query))
files={}
def emit(name,value):
 if name not in files:files[name]=(O/(name+'.jsonl')).open('a',buffering=1)
 files[name].write(json.dumps({'observed_at':time.time(),**value},separators=(',',':'))+'\n')
def resources():
 data=json.loads(k('get','--raw','/api/v1/nodes/colima/proxy/stats/summary'))
 pods=[p for p in data.get('pods',[]) if p.get('podRef',{}).get('namespace') in [NS,WF]]
 node=data.get('node',{});emit('resources',{'node':{x:node.get(x) for x in ['cpu','memory','fs','network']},'pods':pods})
 available=node.get('memory',{}).get('availableBytes')
 if available is not None and available<384*(1<<20):(R/'STOP_LOAD').write_text('Node available memory below 384 MiB')
def objects():
 data=json.loads(k('-n',WF,'get','workflows,pods','-o','json'))
 items=[]
 for i in data.get('items',[]):
  meta=i.get('metadata',{});v={'kind':i['kind'],'metadata':{x:meta.get(x) for x in ['name','uid','creationTimestamp','labels','ownerReferences']},'status':i.get('status',{})}
  if i['kind']=='Workflow':v['spec_bytes']=len(json.dumps(i.get('spec',{})).encode())
  else:v['containers']=[{'name':c['name'],'image':c['image'],'resources':c.get('resources',{})} for c in i.get('spec',{}).get('containers',[])]
  items.append(v)
 emit('kubernetes',{'items':items})
def db():
 q="""SELECT json_build_object('server_now',clock_timestamp(),'runs',COALESCE((SELECT json_agg(x) FROM (SELECT id,status,created_at,updated_at,started_at,finished_at,workflow_name FROM runs ORDER BY created_at) x),'[]'::json),'queue',COALESCE((SELECT json_agg(x) FROM (SELECT status,count(*),min(created_at) AS oldest FROM runs GROUP BY status) x),'[]'::json),'activity',COALESCE((SELECT json_agg(x) FROM (SELECT state,wait_event_type,wait_event,count(*) FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid() GROUP BY state,wait_event_type,wait_event) x),'[]'::json),'database',(SELECT row_to_json(x) FROM (SELECT numbackends,xact_commit,xact_rollback,blks_read,blks_hit,tup_returned,tup_fetched,tup_inserted,tup_updated,tup_deleted,temp_files,temp_bytes,deadlocks,blk_read_time,blk_write_time FROM pg_stat_database WHERE datname=current_database()) x));"""
 emit('database',sql(q))
def statements():
 q="""SELECT COALESCE(json_agg(x),'[]'::json) FROM (SELECT queryid,query,calls,total_exec_time,min_exec_time,max_exec_time,mean_exec_time,stddev_exec_time,rows,shared_blks_hit,shared_blks_read,temp_blks_read,temp_blks_written,wal_bytes FROM pg_stat_statements WHERE dbid=(SELECT oid FROM pg_database WHERE datname=current_database()) AND query NOT LIKE '%pg_stat_%' ORDER BY total_exec_time DESC) x;"""
 emit('sql_statements',{'queries':sql(q)})
def kafka():
 outputs={}
 for topic in ['run-status','node-line']:
  try:outputs[topic]=k('-n',NS,'exec','kafka','--','/opt/bitnami/kafka/bin/kafka-get-offsets.sh','--bootstrap-server','localhost:9092','--topic',topic).strip()
  except Exception as e:outputs[topic]=type(e).__name__
 try:outputs['consumer_groups']=k('-n',NS,'exec','kafka','--','/opt/bitnami/kafka/bin/kafka-consumer-groups.sh','--bootstrap-server','localhost:9092','--all-groups','--describe')
 except Exception as e:outputs['consumer_groups']=type(e).__name__
 emit('kafka',outputs)
pool=concurrent.futures.ThreadPoolExecutor(max_workers=4)
next_at={resources:0,objects:0,db:0,statements:0,kafka:0};intervals={resources:5,objects:3,db:2,statements:15,kafka:30};active={};start=time.monotonic()
while not (R/'STOP_MONITOR').exists():
 now=time.monotonic()
 for fn,future in list(active.items()):
  if future.done():
   try:future.result()
   except Exception as e:emit('monitor_errors',{'probe':fn.__name__,'error':type(e).__name__})
   del active[fn]
 for fn in next_at:
  if fn not in active and now>=next_at[fn]:active[fn]=pool.submit(fn);next_at[fn]=now+intervals[fn]
 time.sleep(.2)
pool.shutdown(wait=True)
print('monitor stopped',flush=True)
