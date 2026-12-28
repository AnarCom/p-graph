"""Summarize measured phases only; stream large telemetry files. Python 3.9+."""
import argparse,collections,csv,datetime,gzip,json,math,pathlib,statistics,re,hashlib,random
TERMINAL={'Succeeded','Failed','Error','Cancelled','Omitted'}
def rows(root,name):
 p=root/(name+'.jsonl')
 if not p.exists():p=p.with_suffix(p.suffix+'.gz')
 if not p.exists():return
 op=gzip.open if p.suffix=='.gz' else open
 with op(p,'rt') as f:
  for line in f:
   if line.strip():yield json.loads(line)
def stats(values):
 a=sorted(v for v in values if v is not None and math.isfinite(v))
 if not a:return {'n':0}
 def q(p):
  i=(len(a)-1)*p;l=int(i);return a[l]+(a[min(l+1,len(a)-1)]-a[l])*(i-l)
 return dict(n=len(a),min=a[0],mean=statistics.mean(a),p50=q(.5),p95=q(.95),p99=q(.99),max=a[-1])
def ts(s):
 if not s:return None
 s=re.sub(r'\.(\d+)',lambda m:'.'+m.group(1).ljust(6,'0')[:6],s.replace('Z','+00:00'))
 return datetime.datetime.fromisoformat(s).timestamp()
def main(root,out):
 out.mkdir(exist_ok=True,parents=True)
 phases={}
 for x in rows(root,'phases'):
  if x['phase'] in ['setup','smoke']:continue
  phases.setdefault(x['phase'],{})[x['event']]=x
 starts=[x['start']['at'] for x in phases.values() if 'start' in x];ends=[x['end']['at'] for x in phases.values() if 'end' in x]
 first=min(starts);last=max(ends)
 def in_window(x):return first<=x['observed_at']<=last
 def phase_at(t):
  return next((k for k,v in phases.items() if v.get('start',{}).get('at',1e30)<=t<=v.get('end',{}).get('at',-1)),'between_phases')
 http=[x for x in rows(root,'http') if x['phase'] not in ['setup','smoke']]
 groups=collections.defaultdict(list)
 for x in http:groups[x['phase']].append(x)
 http_stats={}
 for k,a in groups.items():
  errors=[x for x in a if x.get('error') or not 200<=x['status']<300]
  successes=[x for x in a if x not in errors]
  elapsed=max(x['start']+x['latency_ms']/1000 for x in a)-min(x['start'] for x in a)
  http_stats[k]={'requests':len(a),'errors':len(errors),'status_counts':dict(collections.Counter(str(x['status']) for x in a)),'successful_latency_ms':stats(x['latency_ms'] for x in successes),'all_latency_ms':stats(x['latency_ms'] for x in a),'scheduled_latency_ms':stats(x['scheduled_latency_ms'] for x in a),'dispatch_lag_ms':stats(x['dispatch_lag_ms'] for x in a),'ttfb_ms':stats(x['ttfb_ms'] for x in successes),'observed_request_span_s':elapsed,'delivered_rps':len(a)/elapsed if elapsed else None,'received_MiB':sum(x['bytes'] for x in a)/2**20,'response_MiB_per_s':sum(x['bytes'] for x in successes)/2**20/elapsed if elapsed else None}
 endpoint_stats={}
 for label in sorted(set(x['label'] for x in http)):
  a=[x for x in http if x['label']==label];endpoint_stats[label]={'requests':len(a),'errors':sum(bool(x.get('error')) for x in a),'latency_ms':stats(x['latency_ms'] for x in a if not x.get('error'))}
 runs=[x for x in rows(root,'runs') if x['phase'] not in ['setup','smoke']]
 latest_db={};dbfirst=None;dblast=None;queue=collections.defaultdict(int);activities=collections.defaultdict(int);queue_ages=[]
 for x in rows(root,'database'):
  latest_db.update({r['id']:r for r in x['runs']})
  if not in_window(x):continue
  dbfirst=dbfirst or x;dblast=x
  for q in x['queue']:
   queue[q['status']]=max(queue[q['status']],q['count'])
   if q['status'] in ['Created','Pending','Scheduled'] and q['oldest']:queue_ages.append(max(0,ts(x['server_now'])-ts(q['oldest'])))
  for a in x['activity']:activities['/'.join(str(a.get(k)) for k in ['state','wait_event_type','wait_event'])]=max(activities['/'.join(str(a.get(k)) for k in ['state','wait_event_type','wait_event'])],a['count'])
 workflows={};pods={}
 for x in rows(root,'kubernetes'):
  for obj in x['items']:
   (workflows if obj['kind']=='Workflow' else pods)[obj['metadata']['name']]=obj
 details=[]
 for r in runs:
  d=latest_db.get(r['run_id'],{});w=workflows.get(d.get('workflow_name'),{});ws=w.get('status',{});t=r['request_start']
  terminal_times=[r.get('first_'+s) for s in TERMINAL if r.get('first_'+s)]
  item={'phase':r['phase'],'workload':r['workload'],'run_id':r['run_id'],'status':r.get('status'),'db_status':d.get('status'),'workflow':d.get('workflow_name'),'accept_ms':1000*(r['accepted_at']-t),'run_terminal_s':min(terminal_times)-t if terminal_times else None,'ui_terminal_s':r['terminal_at']-t if r.get('terminal_at') else None,'ui_incomplete':not bool(r.get('terminal_at')),'db_finished_s':ts(d['finished_at'])-t if d.get('finished_at') else None,'db_duration_s':ts(d['finished_at'])-ts(d['created_at']) if d.get('finished_at') else None,'db_to_ws_terminal_s_uncalibrated':min(terminal_times)-ts(d['finished_at']) if terminal_times and d.get('finished_at') else None,'workflow_created_s':ts(w['metadata']['creationTimestamp'])-t if w else None,'workflow_duration_s':ts(ws['finishedAt'])-ts(ws['startedAt']) if ws.get('finishedAt') and ws.get('startedAt') else None,'compute_sum_s':sum(c['compute_s'] for c in r.get('compute',[])) if r.get('compute') else None,'status_frames':r.get('status_frames',0),'status_bytes':r.get('status_bytes',0),'line_frames':r.get('lines_frames',0),'line_bytes':r.get('lines_bytes',0),'cancel_to_run_terminal_s':min(terminal_times)-r['cancel_requested_at'] if terminal_times and r.get('cancel_requested_at') else None}
  details.append(item)
 run_stats={}
 for key in sorted(set((r['phase'],r['workload']) for r in details)):
  a=[r for r in details if (r['phase'],r['workload'])==key]
  run_stats['/'.join(key)]={'accepted':len(a),'statuses':dict(collections.Counter(r['status'] for r in a)),'ui_incomplete':sum(r['ui_incomplete'] for r in a),**{m:stats(r[m] for r in a) for m in ['accept_ms','run_terminal_s','ui_terminal_s','db_finished_s','db_duration_s','db_to_ws_terminal_s_uncalibrated','workflow_created_s','workflow_duration_s','compute_sum_s','cancel_to_run_terminal_s','status_frames','status_bytes','line_frames','line_bytes']}}
 pod_details=[];wf_to_run={d['workflow']:d for d in details if d.get('workflow')}
 for pod in pods.values():
  wf=pod['metadata'].get('labels',{}).get('workflows.argoproj.io/workflow');run=wf_to_run.get(wf)
  if not run:continue
  main=next((c for c in pod['status'].get('containerStatuses',[]) if c['name']=='main'),{})
  if not main.get('image','').startswith('pgraph-python-runner:'):continue
  term=main.get('state',{}).get('terminated',{});created=ts(pod['metadata']['creationTimestamp'])
  pod_details.append({'phase':run['phase'],'workload':run['workload'],'run_id':run['run_id'],'pod':pod['metadata']['name'],'created_epoch':created,'main_start_delay_s':ts(term['startedAt'])-created if term.get('startedAt') else None,'main_duration_s':ts(term['finishedAt'])-ts(term['startedAt']) if term.get('startedAt') and term.get('finishedAt') else None,'exit_code':term.get('exitCode'),'restarts':main.get('restartCount',0)})
 pod_stats={}
 for key in sorted(set((r['phase'],r['workload']) for r in pod_details)):
  a=[r for r in pod_details if (r['phase'],r['workload'])==key]
  pod_stats['/'.join(key)]={'pods':len(a),**{m:stats(r[m] for r in a) for m in ['main_start_delay_s','main_duration_s']}}
 resource_groups=collections.defaultdict(lambda:collections.defaultdict(list));resource_phase=collections.defaultdict(lambda:collections.defaultdict(list));node_cpu=[];node_mem=[];available=[]
 for x in rows(root,'resources'):
  if not in_window(x):continue
  phase=phase_at(x['observed_at']);node=x['node'];node_cpu.append(node.get('cpu',{}).get('usageNanoCores',0)/1e9);node_mem.append(node.get('memory',{}).get('workingSetBytes',0)/2**20);available.append(node.get('memory',{}).get('availableBytes',0)/2**20)
  totals=collections.defaultdict(lambda:collections.defaultdict(float))
  for p in x['pods']:
   name=p['podRef']['name'];role='workflow_tasks' if p['podRef']['namespace'].startswith('workflow-') else next((k for k in ['apiserver','scheduler','postgres','kafka','minio','workflow-controller','argo-server'] if name.startswith(k)),name)
   totals[role]['cpu_cores']+=p.get('cpu',{}).get('usageNanoCores',0)/1e9
   totals[role]['working_set_MiB']+=p.get('memory',{}).get('workingSetBytes',0)/2**20
   totals[role]['rss_MiB']+=p.get('memory',{}).get('rssBytes',0)/2**20
  for role,metrics in totals.items():
   for metric,value in metrics.items():resource_groups[role][metric].append(value);resource_phase[phase+'/'+role][metric].append(value)
 sql=[]
 for x in rows(root,'sql_statements'):
  if x['observed_at']>=first:sql=x['queries']
 sql=sorted(sql,key=lambda x:x['total_exec_time'],reverse=True)
 kafka=[]
 for x in rows(root,'kafka'):
  if in_window(x):kafka.append(x)
 lag=[]
 for x in kafka:
  for line in x.get('consumer_groups','').splitlines():
   parts=line.split()
   if len(parts)>=6 and parts[1] in ['run-status','node-line'] and parts[5].isdigit():lag.append({'topic':parts[1],'lag':int(parts[5]),'at':x['observed_at'],'active':len(parts)>6 and parts[6]!='-'})
 checks=list(rows(root,'download_checks'));check_failures=[]
 block=random.Random(42).randbytes(1<<20);hasher=hashlib.sha256()
 for _ in range(64):hasher.update(block)
 large_hash=hasher.hexdigest()
 for c in checks:
  if c['size']==64<<20 and c['sha256']!=large_hash:check_failures.append(c)
  if c.get('expected_size') is not None and c['size']!=c['expected_size']:check_failures.append(c)
  if c.get('expected_sha256') and c['sha256']!=c['expected_sha256']:check_failures.append(c)
 bysize=collections.defaultdict(set)
 for c in checks:bysize[c['size']].add(c['sha256'])
 database_delta={k:dblast['database'][k]-dbfirst['database'][k] for k in dbfirst['database'] if k!='numbackends' and isinstance(dbfirst['database'][k],(int,float))} if dbfirst and dblast else {}
 incidents=[]
 p=root/'final-pods.json'
 if not p.exists():p=p.with_suffix(p.suffix+'.gz')
 if p.exists():
  with (gzip.open(p,'rt') if p.suffix=='.gz' else p.open()) as f:final_pods=json.load(f)
  for pod in final_pods['items']:
   for c in pod['status'].get('containerStatuses',[]):
    if c.get('restartCount') or c.get('lastState',{}).get('terminated',{}).get('reason')=='OOMKilled':incidents.append({'pod':pod['metadata']['name'],'container':c['name'],'restarts':c['restartCount'],'last_termination':c.get('lastState',{}).get('terminated')})
 summary={'incidents':incidents,'schema_version':1,'quantile_method':'linear interpolation (n-1)*p','measurement_start_epoch':first,'measurement_end_epoch':last,'phases':phases,'http':http_stats,'endpoints':endpoint_stats,'runs':run_stats,'pods':pod_stats,'database':{'delta_counters':database_delta,'peak_status_counts':dict(queue),'pending_queue_oldest_age_s':stats(queue_ages),'peak_activity_by_state':dict(activities)},'resources':{k:{m:stats(v) for m,v in metrics.items()} for k,metrics in resource_groups.items()},'resources_by_phase':{k:{m:stats(v) for m,v in metrics.items()} for k,metrics in resource_phase.items()},'node':{'cpu_cores':stats(node_cpu),'working_set_MiB':stats(node_mem),'available_MiB':stats(available)},'sql_statements':sql,'kafka':{'sampled_active_consumer_lag':{topic:stats(x['lag'] for x in lag if x['topic']==topic and x['active']) for topic in ['run-status','node-line']},'sampled_inactive_group_lag':{topic:stats(x['lag'] for x in lag if x['topic']==topic and not x['active']) for topic in ['run-status','node-line']},'last_sample':kafka[-1] if kafka else None},'output_checks':{'checks':len(checks),'failures':check_failures,'expected_64MiB_sha256':large_hash,'unique_hashes_by_size':{str(k):len(v) for k,v in bysize.items()}},'monitor_errors':list(rows(root,'monitor_errors'))}
 (out/'summary.json').write_text(json.dumps(summary,ensure_ascii=False,indent=2)+'\n')
 with (out/'runs.csv').open('w',newline='') as f:
  writer=csv.DictWriter(f,fieldnames=list(details[0]));writer.writeheader();writer.writerows(details)
 with (out/'pods.csv').open('w',newline='') as f:
  writer=csv.DictWriter(f,fieldnames=list(pod_details[0]));writer.writeheader();writer.writerows(pod_details)
 with (out/'http.csv').open('w',newline='') as f:
  cols=['phase','label','method','path','start','status','bytes','latency_ms','scheduled_latency_ms','dispatch_lag_ms','error'];writer=csv.DictWriter(f,fieldnames=cols,extrasaction='ignore');writer.writeheader();writer.writerows(http)
 with (out/'sql.csv').open('w',newline='') as f:
  if sql:writer=csv.DictWriter(f,fieldnames=list(sql[0]));writer.writeheader();writer.writerows(sql)
 print(json.dumps({'http_requests':len(http),'accepted_runs':len(runs),'summary':str(out/'summary.json')}))
if __name__=='__main__':
 p=argparse.ArgumentParser();p.add_argument('raw',type=pathlib.Path);p.add_argument('out',type=pathlib.Path);a=p.parse_args();main(a.raw,a.out)
