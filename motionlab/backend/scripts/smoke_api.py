"""Real model/API verification on a user-selected local clip; cleans its own test record."""
import argparse
import asyncio
import base64
import json
from pathlib import Path
import time
import cv2
import httpx
import websockets

parser = argparse.ArgumentParser()
parser.add_argument('video', type=Path)
parser.add_argument('--base', default='http://127.0.0.1:3030')
parser.add_argument('--output', type=Path)
args = parser.parse_args()
report = {}

with httpx.Client(base_url=args.base, timeout=60) as client:
    assert client.get('/').status_code == 200
    health = client.get('/api/health').json()
    assert health['model_ready'], health
    print('Frontend and RTMPose ready', flush=True)
    with args.video.open('rb') as video:
        response = client.post('/api/sessions/upload', files={'file': (args.video.name,video,'video/mp4')},
            data={'exercise':'squat','title':'Local API integration verification'})
    response.raise_for_status()
    sid = response.json()['session']['id']
    try:
        deadline = time.monotonic()+600
        last = None
        while time.monotonic()<deadline:
            response = client.get('/api/sessions/'+sid)
            response.raise_for_status()
            result = response.json()
            state = result['session']
            stage = (state['status'],int(state['progress']//20))
            if stage!=last: print(state['status'],round(state['progress']),flush=True);last=stage
            if state['status'] in ('completed','failed','cancelled'): break
            time.sleep(1)
        assert state['status']=='completed',state
        analysis=result['analysis']
        assert analysis['engine']=='rtmpose'
        assert any(len(frame['keypoints'])==17 for frame in analysis['frames'])
        assert analysis['pose3d_status']=='ready',analysis['pose3d_message']
        assert any(len(frame.get('keypoints3d',[]))==17 for frame in analysis['frames'])
        media=client.get('/api/sessions/'+sid+'/video',headers={'Range':'bytes=0-99'})
        assert media.status_code==206 and len(media.content)==100
        assert client.get('/api/export/'+sid).status_code==200
        report.update({'frontend_http':200,'upload_analysis':'completed','engine':analysis['engine'],
            'frames':len(analysis['frames']),'rep_count':analysis['rep_count'],
            'pose3d_status':analysis['pose3d_status'],'video_range':206,'export':200})
        # Live connection uses the actual RTMPose engine. Keep this test on localhost.
        ticket_response=client.post('/api/live/ticket',json={'exercise':'squat'})
        ticket_response.raise_for_status()
        ticket=ticket_response.json()
        local_api_port=8030 if ':3030' in args.base else 8000
        link=f"ws://127.0.0.1:{local_api_port}/ws/live?ticket={ticket['ticket']}"
        capture=cv2.VideoCapture(str(args.video));ok,image=capture.read();capture.release()
        assert ok
        image=cv2.resize(image,(int(image.shape[1]*480/image.shape[0]),480))
        ok,jpeg=cv2.imencode('.jpg',image);assert ok
        async def live():
            async with websockets.connect(link,origin=args.base,max_size=2**20) as ws:
                assert json.loads(await ws.recv())['type']=='ready'
                await ws.send(json.dumps({'type':'frame','timestamp':0,'image':base64.b64encode(jpeg).decode()}))
                frame=json.loads(await ws.recv())
                assert frame['type']=='result'
                assert len(frame['frame']['keypoints'])==17
                await ws.send(json.dumps({'type':'stop'}))
                assert json.loads(await ws.recv())['type']=='stopped'
                return len(frame['frame']['keypoints'])
        report['live_keypoints']=asyncio.run(live())
    finally:
        deleted=client.delete('/api/sessions/'+sid)
        report['test_record_deleted']=deleted.status_code==200
    if args.output: args.output.write_text(json.dumps(report,indent=2),encoding='utf-8')
    print(json.dumps(report,indent=2),flush=True)
