"""Read-only derivation from immutable baseline; no application or cluster changes."""
import collections,csv,datetime,gzip,importlib.util,json,pathlib,re,shlex
HERE=pathlib.Path(__file__).resolve().parent
BASE=HERE.parents[1]/'baselines/2026-12-27-919b1b8'
spec=importlib.util.spec_from_file_location('baseline_summary',BASE/'tools/summarize.py');mod=importlib.util.module_from_spec(spec);spec.loader.exec_module(mod)
ts=mod.ts;stats=mod.stats

def read(name):
 with gzip.open(BASE/'raw'/(name+'.gz'),'rt') as f:return json.load(f)
def jsonl(name):
 with gzip.open(BASE/'raw'/(name+'.jsonl.gz'),'rt') as f:return [json.loads(l) for l in f]
runs={r['run_id']:r for r in jsonl('runs') if r['phase'] not in ['smoke','setup']}
publications=[]
with gzip.open(BASE/'raw/scheduler.log.gz','rt') as f:
 for line in f:
  if 'kafka status event published' not in line:continue
  fields=dict(v.split('=',1) for v in shlex.split(line) if '=' in v)
  run_id=fields['key'].split(':')[0]
  if run_id not in runs:continue
  r=runs[run_id]
  publications.append({'run_id':run_id,'phase':r['phase'],'workload':r['workload'],'key':fields['key'],'status':fields['status'],'node_event':':' in fields['key'],'event_created_epoch':ts(fields['updated_at']),'published_epoch':ts(fields['time']),'publish_wall_s':ts(fields['time'])-ts(fields['updated_at'])})
objects=read('final-workflows.json')['items'];workflows={x['metadata']['name']:x for x in objects if x['kind']=='Workflow'};db={r['id']:r for r in read('final-database.json')['runs']}
pods_by_wf=collections.defaultdict(list)
for p in objects:
 if p['kind']!='Pod':continue
 c=next((c for c in p['status'].get('containerStatuses',[]) if c['name']=='main' and c['image'].startswith('pgraph-python-runner:')),None)
 if not c:continue
 term=c.get('state',{}).get('terminated',{})
 if not term.get('startedAt') or not term.get('finishedAt'):continue
 wf=p['metadata']['labels']['workflows.argoproj.io/workflow'];node_id=p['metadata']['annotations']['workflows.argoproj.io/node-id'];node=workflows[wf]['status']['nodes'][node_id]
 pods_by_wf[wf].append({'node':node['displayName'],'start':ts(term['startedAt']),'end':ts(term['finishedAt']),'pod_created':ts(p['metadata']['creationTimestamp'])})
details=[];chain_gaps=[]
for rid,r in runs.items():
 wf=workflows[db[rid]['workflow_name']];pods=pods_by_wf[wf['metadata']['name']];end=min(r['first_'+s] for s in mod.TERMINAL if r.get('first_'+s));start=r['request_start'];created=ts(wf['metadata']['creationTimestamp']);main_start=min(p['start'] for p in pods);main_end=max(p['end'] for p in pods)
 d={'run_id':rid,'phase':r['phase'],'workload':r['workload'],'post_to_workflow_s':created-start,'workflow_to_first_main_s':main_start-created,'first_to_last_main_s':main_end-main_start,'last_main_to_run_terminal_s':end-main_end,'total_run_terminal_s':end-start,'pre_workflow_fraction':(created-start)/(end-start)}
 details.append(d)
 if r['workload']=='chain4':
  ordered=sorted(pods,key=lambda p:int(p['node'][1:]))
  for a,b in zip(ordered,ordered[1:]):chain_gaps.append({'run_id':rid,'source':a['node'],'target':b['node'],'main_gap_s':b['start']-a['end'],'next_pod_created_after_main_end_s':b['pod_created']-a['end']})
summary={'application_commit':'919b1b8fbbd6596b71611b0870cf45a116f34fb0','method':'publication wall time is log time minus event.updated_at, same scheduler clock; includes serialization, batching, broker acknowledgement and logging. Stage boundaries use host/VM clocks and second-resolution Kubernetes timestamps; they are descriptive, not isolated causal savings.','publish_wall_s':stats(x['publish_wall_s'] for x in publications),'publish_by_phase':{p:stats(x['publish_wall_s'] for x in publications if x['phase']==p) for p in sorted(set(x['phase'] for x in publications))},'scheduled_node_publish_wall_s':stats(x['publish_wall_s'] for x in publications if x['node_event'] and x['status']=='Scheduled'),'decomposition':{},'chain_inter_node_gap_s':stats(x['main_gap_s'] for x in chain_gaps),'chain_next_pod_created_after_main_end_s':stats(x['next_pod_created_after_main_end_s'] for x in chain_gaps),'chain_gaps':chain_gaps}
for phase,workload in sorted(set((r['phase'],r['workload']) for r in details)):
 a=[r for r in details if r['phase']==phase and r['workload']==workload]
 summary['decomposition'][phase+'/'+workload]={m:stats(r[m] for r in a) for m in ['post_to_workflow_s','workflow_to_first_main_s','first_to_last_main_s','last_main_to_run_terminal_s','total_run_terminal_s','pre_workflow_fraction']}
(HERE/'derived.json').write_text(json.dumps(summary,indent=2)+'\n')
for name,data in [('publication_samples.csv',publications),('run_stages.csv',details)]:
 with (HERE/name).open('w',newline='') as f:w=csv.DictWriter(f,fieldnames=list(data[0]));w.writeheader();w.writerows(data)
print(json.dumps({'published_events':len(publications),'publish_wall_s':summary['publish_wall_s'],'chain_gap_s':summary['chain_inter_node_gap_s']},indent=2))
for k in ['short/short','mixed_matched/short','chain4/chain4','long_matched/long']:
 print(k,{m:round(v['p50'],3) for m,v in summary['decomposition'][k].items()})
