import tempfile, os, subprocess, sys, time, json, uuid
from urllib.request import Request,urlopen
from urllib.error import HTTPError
from pathlib import Path
with tempfile.TemporaryDirectory() as d:
 env={**os.environ,'YT_SLIDES_HOME':d};p=subprocess.Popen([sys.executable,'local_bridge.py'],env=env,stdout=subprocess.PIPE,text=True)
 try:
  assert '127.0.0.1:8765' in p.stdout.readline();token=Path(d,'token').read_text()
  def call(path,body=None,key=token,origin=None):
   headers={'Authorization':'Bearer '+key,'Content-Type':'application/json'}
   if origin:headers['Origin']=origin
   r=Request('http://127.0.0.1:8765'+path,data=None if body is None else json.dumps(body).encode(),headers=headers)
   try:
    with urlopen(r,timeout=5) as res:return res.status,json.load(res)
   except HTTPError as e:return e.code,json.load(e)
  assert call('/v1/jobs',key='bad')[0]==401
  assert call('/v1/jobs',origin='https://example.com')[0]==403
  assert call('/v1/jobs',{'url':'https://example.com/watch?v=abcdefghijk'})[0]==400
  rid=str(uuid.uuid4());body={'url':'https://youtu.be/abcdefghijk','requestId':rid,'interval':2}
  assert call('/v1/jobs',body)[0]==201
  assert call('/v1/jobs',body)[0]==200
  assert call('/v1/jobs',{**body,'interval':5})[0]==400
  poll=call('/v1/agent/poll',{'jobs':[]})[1];assert poll['requests'][0]['id']==rid
  jid=str(uuid.uuid4());assert call('/v1/agent/ack',{'requestId':rid,'jobId':jid,'state':'opening'})[0]==200
  assert not call('/v1/agent/poll',{'jobs':[]})[1]['requests']
  snap={'requestId':rid,'jobId':jid,'state':'completed','videoId':'abcdefghijk','progress':100,'count':1,'result':{'pendingCount':1,'files':[{'name':'00-00-01-000.png','state':'pending','driveId':None}]}}
  assert call('/v1/agent/poll',{'jobs':[snap]})[0]==200
  status=call('/v1/jobs/'+rid)[1];assert status['state']=='completed' and status['result']['pendingCount']==1
  assert call('/v1/agent/poll',{'jobs':[{**snap,'state':'running'}]})[0]==200
  assert call('/v1/jobs/'+rid)[1]['state']=='completed'
  print('12 HTTP assertions passed')
 finally:p.terminate();p.wait(timeout=5)
