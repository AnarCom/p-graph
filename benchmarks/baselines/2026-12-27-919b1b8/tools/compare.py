"""Compare two result directories; flag protocol mismatches and correctness separately."""
import argparse,json,pathlib

def load(p):return json.loads(p.read_text())
def compare(old,new):
 a=load(old/'summary.json');b=load(new/'summary.json')
 profiles=[]
 for p in [old,new]:
  path=p/'profile.json'
  if not path.exists():path=p.parent/'profile.json'
  profiles.append(load(path) if path.exists() else None)
 warnings=[]
 if None in profiles:warnings.append('Missing profile.json: environment/workload comparability is unverified.')
 elif profiles[0]!=profiles[1]:warnings.append('profile.json differs: compare only after reviewing hardware, limits, workloads and protocol.')
 for key in ['http','runs']:
  if set(a[key])!=set(b[key]):warnings.append(key+' phase sets differ; missing phases are not improvements.')
 result={'warnings':warnings,'correctness':[],'metrics':[]}
 for key in sorted(set(a['http'])&set(b['http'])):
  x,y=a['http'][key],b['http'][key]
  result['correctness'].append({'phase':key,'kind':'http','old_n':x['requests'],'new_n':y['requests'],'old_error_rate':x['errors']/x['requests'],'new_error_rate':y['errors']/y['requests']})
  for metric in ['successful_latency_ms','scheduled_latency_ms','dispatch_lag_ms']:
   for q in ['p50','p95','p99']:
    ov=x[metric].get(q);nv=y[metric].get(q)
    if ov is not None and nv is not None:result['metrics'].append({'phase':key,'metric':metric+'.'+q,'old':ov,'new':nv,'change_percent':100*(nv/ov-1) if ov else None})
 for key in sorted(set(a['runs'])&set(b['runs'])):
  x,y=a['runs'][key],b['runs'][key]
  result['correctness'].append({'phase':key,'kind':'run','old_accepted':x['accepted'],'new_accepted':y['accepted'],'old_statuses':x['statuses'],'new_statuses':y['statuses'],'old_ui_incomplete':x['ui_incomplete'],'new_ui_incomplete':y['ui_incomplete']})
  for metric in ['accept_ms','run_terminal_s','ui_terminal_s','workflow_created_s','cancel_to_run_terminal_s']:
   for q in ['p50','p95','p99']:
    ov=x[metric].get(q);nv=y[metric].get(q)
    if ov is not None and nv is not None:result['metrics'].append({'phase':key,'metric':metric+'.'+q,'old':ov,'new':nv,'change_percent':100*(nv/ov-1) if ov else None})
 for role in sorted(set(a['resources'])&set(b['resources'])):
  for metric in ['cpu_cores','working_set_MiB','rss_MiB']:
   for statistic in ['mean','max']:
    ov=a['resources'][role][metric].get(statistic);nv=b['resources'][role][metric].get(statistic)
    if ov is not None and nv is not None:result['metrics'].append({'phase':'resources/'+role,'metric':metric+'.'+statistic,'old':ov,'new':nv,'change_percent':100*(nv/ov-1) if ov else None})
 result['correctness'].append({'kind':'incidents','old':a.get('incidents'),'new':b.get('incidents')})
 result['correctness'].append({'kind':'output_checks','old':a['output_checks'],'new':b['output_checks']})
 result['note']='Negative latency change means faster among measured completions. Never interpret it as a win without checking failures, accepted counts, unfinished UI states and profile warnings. Small-N tails are descriptive only.'
 return result
if __name__=='__main__':
 p=argparse.ArgumentParser();p.add_argument('old',type=pathlib.Path);p.add_argument('new',type=pathlib.Path);p.add_argument('--out',type=pathlib.Path);a=p.parse_args();s=json.dumps(compare(a.old,a.new),ensure_ascii=False,indent=2)+'\n'
 if a.out:a.out.write_text(s)
 else:print(s,end='')
