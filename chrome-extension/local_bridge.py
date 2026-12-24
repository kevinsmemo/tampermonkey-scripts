#!/usr/bin/env python3
"""Private loopback job API. Python 3.9+, standard library only."""
import json, os, re, secrets, sqlite3, time, uuid, hmac
from pathlib import Path
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, parse_qs
HOME = Path(os.environ.get('YT_SLIDES_HOME', str(Path.home()/'.youtube-slides')))
HOST, PORT = '127.0.0.1', 8765
EXT_ORIGIN = 'chrome-extension://kbghnfojpidgmkfmjnajikpnhgcpphan'
STATES = {'queued','opening','running','paused','saving','completed','failed','interrupted','cancelled','rejected'}
FINAL = {'completed','failed','interrupted','cancelled','rejected'}
def token():
    HOME.mkdir(mode=0o700, parents=True, exist_ok=True)
    path=HOME/'token'
    try:
        fd=os.open(path,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600)
        with os.fdopen(fd,'w') as f: f.write(secrets.token_hex(32))
    except FileExistsError: pass
    value=path.read_text().strip()
    if not re.fullmatch(r'[a-f0-9]{64}',value): raise RuntimeError('Invalid token file')
    return value

def db():
    c=sqlite3.connect(HOME/'jobs.sqlite3',timeout=10)
    c.execute('CREATE TABLE IF NOT EXISTS jobs (id TEXT PRIMARY KEY, payload TEXT NOT NULL, updated REAL NOT NULL)')
    return c

def read(c,id):
    r=c.execute('SELECT payload FROM jobs WHERE id=?',(id,)).fetchone()
    return json.loads(r[0]) if r else None

def save(c,j):
    j['updatedAt']=time.time();c.execute('INSERT OR REPLACE INTO jobs VALUES(?,?,?)',(j['requestId'],json.dumps(j,ensure_ascii=False),j['updatedAt']))

def rows(c): return [json.loads(r[0]) for r in c.execute('SELECT payload FROM jobs ORDER BY updated DESC')]

def params(data):
    if not isinstance(data,dict): raise ValueError('Expected JSON object')
    u=urlparse(str(data.get('url','')).strip());vid=''
    if u.scheme!='https' or u.username or u.password or u.port: raise ValueError('HTTPS YouTube URL required')
    if u.hostname=='youtu.be': vid=u.path.strip('/')
    elif u.hostname in ('youtube.com','www.youtube.com','m.youtube.com'):
        if u.path=='/watch': vid=parse_qs(u.query).get('v',[''])[0]
        elif re.fullmatch(r'/(shorts|live)/[\w-]{11}/?',u.path): vid=u.path.strip('/').split('/')[-1]
    if not re.fullmatch(r'[A-Za-z0-9_-]{11}',vid): raise ValueError('Invalid YouTube video URL')
    mode=data.get('mode','slides');interval=data.get('interval',2);fmt=data.get('format','png')
    if mode not in ('slides','subtitle') or type(interval)!=int or interval not in (1,2,3,5,10) or fmt not in ('png','webp'): raise ValueError('Invalid capture options')
    return dict(url='https://www.youtube.com/watch?v='+vid,mode=mode,interval=interval,format=fmt)

def dispatch(method,path,data):
    with db() as c:
        c.execute('BEGIN IMMEDIATE')
        if method=='POST' and path=='/v1/jobs':
            p=params(data);key=data.get('requestId') or str(uuid.uuid4())
            if not isinstance(key,str) or str(uuid.UUID(key))!=key: raise ValueError('requestId must be canonical UUID')
            prior=read(c,key)
            if prior:
                if prior['params']!=p: raise ValueError('requestId already used with other options')
                return 200,prior
            if sum(j['state'] not in FINAL for j in rows(c))>=30: raise ValueError('Queue full')
            j=dict(requestId=key,params=p,state='submitted',createdAt=time.time());save(c,j);return 201,j
        if method=='GET' and path=='/v1/jobs': return 200,rows(c)[:100]
        if method=='GET' and path.startswith('/v1/jobs/'):
            j=read(c,path.rsplit('/',1)[-1]);return (200,j) if j else (404,{'error':'Unknown request'})
        if method=='POST' and path=='/v1/agent/poll':
            reports=data.get('jobs',[])
            if not isinstance(reports,list) or len(reports)>100: raise ValueError('Invalid reports')
            for s in reports:
                if not isinstance(s,dict): continue
                j=read(c,s.get('requestId',''))
                if not j or s.get('state') not in STATES or j['state']=='rejected': continue
                if j.get('jobId') and j['jobId']!=s.get('jobId'): continue
                if j['state'] in FINAL and j['state']!=s['state']: continue
                j.update({k:s[k] for k in ('jobId','videoId','title','state','progress','count','error','result') if k in s});save(c,j)
            return 200,{'requests':[{'id':j['requestId'],'params':j['params']} for j in reversed(rows(c)) if j['state']=='submitted'][:10]}
        if method=='POST' and path=='/v1/agent/ack':
            j=read(c,data.get('requestId',''))
            if not j:return 404,{'error':'Unknown request'}
            if j['state']=='submitted' and data.get('state') in STATES:
                j.update({k:data[k] for k in ('jobId','state','error') if k in data});save(c,j)
            return 200,j
        return 404,{'error':'Unknown endpoint'}

class Handler(BaseHTTPRequestHandler):
    def log_message(self,*args): pass
    def handle_request(self):
        self.connection.settimeout(10)
        if self.headers.get('Host')!=f'{HOST}:{PORT}' or self.headers.get('Origin') not in (None,EXT_ORIGIN): return self.send_json(403,{'error':'Forbidden host/origin'})
        if not hmac.compare_digest(self.headers.get('Authorization',''),'Bearer '+self.server.secret): return self.send_json(401,{'error':'Unauthorized'})
        try:
            data={}
            if self.command=='POST':
                if self.headers.get_content_type()!='application/json':raise ValueError('JSON required')
                n=int(self.headers.get('Content-Length','0'))
                if not 0<n<=32*1024*1024:raise ValueError('Invalid body size')
                data=json.loads(self.rfile.read(n));
                if not isinstance(data,dict):raise ValueError('JSON object required')
            code,out=dispatch(self.command,urlparse(self.path).path,data);self.send_json(code,out)
        except (ValueError,TypeError,KeyError) as e:self.send_json(400,{'error':str(e)[:200]})
        except Exception:self.send_json(500,{'error':'Local bridge error'})
    def send_json(self,code,data):
        b=json.dumps(data,ensure_ascii=False).encode();self.send_response(code);self.send_header('Content-Type','application/json');self.send_header('Cache-Control','no-store');self.send_header('Content-Length',str(len(b)));self.end_headers();self.wfile.write(b)
    do_GET=do_POST=handle_request
if __name__=='__main__':
    import argparse
    p=argparse.ArgumentParser();p.add_argument('--show-token',action='store_true');a=p.parse_args();secret=token()
    if a.show_token:print(secret)
    else:
        with ThreadingHTTPServer((HOST,PORT),Handler) as server:
            server.secret=secret;print(f'YouTube Slides local bridge on http://{HOST}:{PORT}',flush=True);server.serve_forever()
