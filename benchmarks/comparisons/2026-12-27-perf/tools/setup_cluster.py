import json,subprocess,pathlib,secrets,os,yaml,sys
ROOT=pathlib.Path(__file__).parent
NS=os.environ.get('PGRAPH_BASELINE_NAMESPACE','pgraph-baseline-919b'); WF=os.environ.get('PGRAPH_BASELINE_WORKFLOW_NAMESPACE','workflow-baseline-919b')
IMAGE=os.environ.get('PGRAPH_BASELINE_IMAGE','pgraph-baseline:919b1b8')
def kubectl(*args,**kwargs):return subprocess.check_output(['kubectl','--context','colima',*args],stderr=subprocess.PIPE,**kwargs)
private=ROOT/'private';private.mkdir(mode=0o700,exist_ok=True)
credentials={'postgres':secrets.token_urlsafe(24),'minio_user':'baseline','minio_password':secrets.token_urlsafe(24)}
cred=private/'credentials.json'
if cred.exists():credentials=json.loads(cred.read_text())
else:cred.write_text(json.dumps(credentials));cred.chmod(0o600)
raw=subprocess.check_output(['helm','template','baseline919b',str(ROOT/'source/deploy/helm/pgraph'),'--namespace',NS,'--set','argo.workflowNamespace='+WF,'--set','apiserver.image='+IMAGE,'--set','scheduler.image='+IMAGE,'--set','migrator.image='+IMAGE],text=True,stderr=subprocess.PIPE)
objects=list(yaml.safe_load_all(raw));out=[]
def transform(v):
 if isinstance(v,dict):return {k:(NS if k=='namespace' and x=='pgraph' else transform(x)) for k,x in v.items()}
 if isinstance(v,list):return [transform(x) for x in v]
 if isinstance(v,str):return v.replace('pgraph.svc',NS+'.svc').replace('.pgraph:', '.'+NS+':').replace('-n pgraph','-n '+NS).replace('--namespace=pgraph','--namespace='+NS)
 return v
for obj in objects:
 if not obj or obj['kind'] in ['CustomResourceDefinition','ClusterRole','ClusterRoleBinding','Ingress','PersistentVolumeClaim','PriorityClass']:continue
 obj=transform(obj);kind=obj['kind'];name=obj['metadata']['name']
 if kind!='Namespace':obj['metadata'].setdefault('namespace',NS)
 if kind=='Namespace':
  if name!=WF:continue
 if kind=='Secret':
  if name=='postgres-secret':obj.pop('data',None);obj['stringData']={'POSTGRES_PASSWORD':credentials['postgres']}
  if name=='minio-root':obj.pop('data',None);obj['stringData']={'rootUser':credentials['minio_user'],'rootPassword':credentials['minio_password']}
 if kind=='ConfigMap':
  if name.endswith('-file-config'):
   for key,text in list(obj.get('data',{}).items()):
    cfg=yaml.safe_load(text)
    if isinstance(cfg,dict):
     if 'database_url' in cfg:cfg['database_url']='postgres://pgraph:'+credentials['postgres']+'@postgres.'+NS+'.svc:5432/pgraph?sslmode=disable'
     if 's3' in cfg:cfg['s3']['access_key']=credentials['minio_user'];cfg['s3']['secret_key']=credentials['minio_password']
     obj['data'][key]=yaml.safe_dump(cfg)
 spec=obj.get('spec',{}) if kind=='Pod' else obj.get('spec',{}).get('template',{}).get('spec',{})
 if spec:
  for vol in spec.get('volumes',[]):
   if 'hostPath' in vol or 'persistentVolumeClaim' in vol:
    vol.pop('hostPath',None);vol.pop('persistentVolumeClaim',None);vol['emptyDir']={}
  for c in spec.get('initContainers',[]):
   if 'busybox' in c['image']:c['image']='alpine:3.20'
   c['imagePullPolicy']='IfNotPresent'
  for c in spec.get('containers',[]):
   c['imagePullPolicy']='IfNotPresent'
   c['image']=c['image'].replace(':v3.5.0',':v3.4.6')
   cpu,mem='1','512Mi'
   if c['name'] in ['apiserver','scheduler','migrator']:
    c['command']=['/app/'+c['name']]
    if c['name']!='apiserver':mem='256Mi'
   elif c['name']=='postgres':
    mem='768Mi';c['args']=['-c','shared_preload_libraries=pg_stat_statements','-c','pg_stat_statements.track=all','-c','track_io_timing=on']
   elif c['name']=='kafka':
    mem='1024Mi';c.setdefault('env',[]).append({'name':'KAFKA_HEAP_OPTS','value':'-Xmx512m -Xms512m'})
   elif c['name'] in ['argo-server','workflow-controller']:mem='256Mi'
   c['resources']={'requests':{'cpu':'50m','memory':'64Mi'},'limits':{'cpu':cpu,'memory':mem}}
 out.append(obj)
out.insert(0,{'apiVersion':'v1','kind':'Namespace','metadata':{'name':NS,'labels':{'pgraph-baseline':'919b1b8'}}})
for obj in out:obj['metadata'].setdefault('labels',{})['pgraph-baseline']='919b1b8'
path=private/'resources.json';path.write_text(json.dumps({'apiVersion':'v1','kind':'List','items':out}));path.chmod(0o600)
summary=[{'kind':o['kind'],'ns':o['metadata'].get('namespace'),'name':o['metadata']['name']} for o in out]
(ROOT/'resources-inventory.json').write_text(json.dumps(summary,indent=2)+'\n')
print(json.dumps({'resources':len(out),'kinds':sorted(set(o['kind'] for o in out))}))
if '--apply-infra' in sys.argv:
 infra=[o for o in out if not (o['kind']=='Job' or (o['kind']=='Deployment' and o['metadata']['name'] in ['apiserver','scheduler']))]
 path=private/'infra.json';path.write_text(json.dumps({'apiVersion':'v1','kind':'List','items':infra}));path.chmod(0o600)
if '--apply' in sys.argv or '--apply-infra' in sys.argv:
 print(kubectl('apply','-f',str(path),text=True))
