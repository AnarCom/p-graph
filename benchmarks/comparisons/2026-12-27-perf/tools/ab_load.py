"""Identical fresh A/B workload. Run after one smoke warmup; I/O failures stay in raw."""
import asyncio,aiohttp,argparse,hashlib,json,pathlib,random,time
from benchmark import Bench

async def main(url,out):
 b=Bench(url,out)
 await b.main('prepare')
 async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=90),connector=aiohttp.TCPConnector(limit=64)) as b.http:
  b.terminal_grace=20
  for rate in [100,1000]:await b.api_phase(rate,10,b.pipelines['short'])
  phases=[('short',['short']*12,1),('long_matched',['long']*6,.5),('mixed_matched',['short','long','short']*6,1.5),('chain4',['chain4']*3,1),('wide4',['wide4']*3,1),('cpu_trace',['cpu']*4,1),('burst',['short']*20,0)]
  for name,sequence,rate in phases:await b.phase_runs(name,sequence,rate,timeout=120)
  await b.cancel_phase(False);await b.cancel_phase(True);await b.phase_runs('controlled_failure',['failure']*2,1,timeout=120)
  b.phase='output_verification';seen=set()
  for r in b.runs:
   if r['status']!='Succeeded' or r['workload'] in seen:continue
   seen.add(r['workload']);port='result0' if r['workload']=='wide4' else 'result'
   try:
    data=await b.request('GET',f"/runs/{r['run_id']}/outputs/{port}",label='verify_output')
    b.emit('download_checks',{'phase':b.phase,'workload':r['workload'],'size':len(data),'sha256':hashlib.sha256(data).hexdigest(),'expected_sha256':hashlib.sha256(random.Random(42).randbytes(1024)).hexdigest()})
   except Exception as e:b.emit('errors',{'phase':b.phase,'error':str(e)})
  for size in [1<<20,16<<20,64<<20]:
   b.phase='upload_'+str(size);b.emit('phases',{'phase':b.phase,'event':'start','at':time.time()})
   for _ in range(3):
    try:await b.upload(size)
    except Exception as e:b.emit('errors',{'phase':b.phase,'error':str(e)})
   b.emit('phases',{'phase':b.phase,'event':'end','at':time.time()})
  runs=await b.phase_runs('artifact64',['large64'],1,timeout=120)
  if not runs or runs[0]['status']!='Succeeded':raise RuntimeError('large artifact did not complete')
  path=f"/runs/{runs[0]['run_id']}/outputs/result"
  expected=hashlib.sha256();block=random.Random(42).randbytes(1<<20)
  for _ in range(64):expected.update(block)
  for concurrency,rounds in [(1,3),(4,1)]:
   b.phase=f'download_{64<<20}_concurrency_{concurrency}';b.emit('phases',{'phase':b.phase,'event':'start','at':time.time(),'concurrency':concurrency,'rounds':rounds})
   async def one():
    try:
     data=await b.request('GET',path,label='output_download');b.emit('download_checks',{'phase':b.phase,'size':len(data),'expected_size':64<<20,'sha256':hashlib.sha256(data).hexdigest(),'expected_sha256':expected.hexdigest()})
    except Exception as e:b.emit('errors',{'phase':b.phase,'error':str(e)})
   for _ in range(rounds):await asyncio.gather(*(one() for _ in range(concurrency)))
   b.emit('phases',{'phase':b.phase,'event':'end','at':time.time()})
 print('A/B load complete',flush=True)
if __name__=='__main__':
 p=argparse.ArgumentParser();p.add_argument('--url',required=True);p.add_argument('--out',required=True);a=p.parse_args();asyncio.run(main(a.url,a.out))
