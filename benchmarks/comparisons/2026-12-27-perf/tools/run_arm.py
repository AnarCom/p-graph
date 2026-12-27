import pathlib,subprocess,json,time,sys,urllib.request,os
arm=sys.argv[1]
if arm not in ('original','improved'):raise ValueError('arm must be original or improved')
R=pathlib.Path(os.environ['PGRAPH_AB_ROOT'])/arm;NS='pgraph-ab-'+arm;WF='workflow-ab-'+arm
if (R/'raw').exists() and any((R/'raw').iterdir()):raise RuntimeError('Use a fresh arm directory; raw evidence already exists')
PY=sys.executable;K=['kubectl','--context','colima'];url='http://127.0.0.1:18084/api/v1'
def k(*args):return subprocess.check_output(K+list(args),stderr=subprocess.PIPE,text=True,timeout=30)
nodes=json.loads(k('get','nodes','-o','json'));(R/'initial-environment.json').write_text(json.dumps({'nodes':[{'name':n['metadata']['name'],'capacity':n['status']['capacity'],'allocatable':n['status']['allocatable'],'nodeInfo':n['status']['nodeInfo']} for n in nodes['items']]}))
fwdlog=(R/'forward.log').open('w');fwd=subprocess.Popen(K+['-n',NS,'port-forward','--address','127.0.0.1','service/apiserver-service','18084:8080'],stdout=fwdlog,stderr=subprocess.STDOUT)
monitor=None
try:
 for _ in range(100):
  try:
   with urllib.request.urlopen(url+'/node-catalog',timeout=1) as r:assert r.status==200
   break
  except Exception:time.sleep(.2)
 else:raise RuntimeError('port forward unavailable')
 monlog=(R/'monitor.log').open('w');monitor=subprocess.Popen([PY,str(R/'monitor.py')],stdout=monlog,stderr=subprocess.STDOUT)
 with (R/'smoke.log').open('w') as f:subprocess.run([PY,str(R/'benchmark.py'),'--url',url,'--stage','smoke'],check=True,stdout=f,stderr=subprocess.STDOUT)
 k('-n',NS,'exec','postgres-0','--','psql','-U','pgraph','-d','pgraph','-At','-c','SELECT pg_stat_statements_reset();')
 print(arm,'warmup completed; measurement started',flush=True)
 with (R/'load.log').open('w') as f:subprocess.run([PY,str(R/'ab_load.py'),'--url',url,'--out',str(R/'raw')],check=True,stdout=f,stderr=subprocess.STDOUT)
 print(arm,'measurement complete; capturing diagnostics',flush=True)
 # Preserve the OOM state and previous logs before another possible restart.
 pods=json.loads(k('-n',NS,'get','pods','-o','json'));(R/'raw/pods-after-load.json').write_text(json.dumps(pods))
 restarted=any(c.get('restartCount',0) for p in pods['items'] if p['metadata']['name'].startswith('apiserver-') for c in p['status'].get('containerStatuses',[]))
 if restarted:
  (R/'raw/api-before-restart.log').write_text(k('-n',NS,'logs','deployment/apiserver','--previous'))
 time.sleep(3)
 subprocess.run([PY,str(R/'capture.py')],check=True)
finally:
 (R/'STOP_MONITOR').touch()
 if monitor:
  try:monitor.wait(timeout=30)
  except subprocess.TimeoutExpired:monitor.terminate();monitor.wait(timeout=10)
 fwd.terminate()
 try:fwd.wait(timeout=10)
 except subprocess.TimeoutExpired:fwd.kill();fwd.wait()
 fwdlog.close()
subprocess.run(['python3',str(R/'summarize.py'),str(R/'raw'),str(R/'results')],check=True)
print(arm,'results saved',flush=True)
