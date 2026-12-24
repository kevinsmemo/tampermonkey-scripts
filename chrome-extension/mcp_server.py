#!/usr/bin/env python3
"""MCP adapter using official Python SDK (install requirements-mcp.txt)."""
import json
from urllib.request import Request, urlopen
from local_bridge import token
from mcp.server.fastmcp import FastMCP
mcp=FastMCP('YouTube Slides')
def request(path,body=None):
    req=Request('http://127.0.0.1:8765'+path,data=None if body is None else json.dumps(body).encode(),headers={'Authorization':'Bearer '+token(),'Content-Type':'application/json'})
    with urlopen(req,timeout=15) as r:return json.load(r)
@mcp.tool()
def submit_capture(url:str, mode:str='slides', interval:int=2, format:str='png', request_id:str='')->dict:
    """Submit an authorized YouTube capture job; Chrome must be running. Returns requestId, not completed images."""
    body=dict(url=url,mode=mode,interval=interval,format=format)
    if request_id:body['requestId']=request_id
    return request('/v1/jobs',body)
@mcp.tool()
def capture_status(request_id:str)->dict:
    """Check task state and, when available, video-level local/cloud image catalog and pending count."""
    import uuid
    return request('/v1/jobs/'+str(uuid.UUID(request_id)))
@mcp.tool()
def list_captures()->list:
    """List the most recent 100 bridge-submitted tasks."""
    return request('/v1/jobs')
if __name__=='__main__':mcp.run(transport='stdio')
