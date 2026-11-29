"""Headless Chrome with two fake cameras: the live screen lists them, switches, remembers the choice, fits 390px.

FR-LIVE-14 (2026-11-14). Start the built web app first with the API pointed at an unreachable address, so the check
never calls the hosted server, e.g. in motionlab/ (PowerShell):
  $env:INFERENCE_API_URL='http://127.0.0.1:9'; ..\.runtime\node-v24.22.1-win-x64\node.exe node_modules\next\dist\bin\next start -p 3042 -H 127.0.0.1
then:
  backend\.venv\Scripts\python.exe -X utf8 scripts/check_camera_devices.py http://localhost:3042/?view=live <scratch dir> <screenshot prefix>
Needs Google Chrome and the websockets package (backend venv). Prints ALL CHECKS PASSED or fails on the first assert.

argv: page_url  scratch_dir  screenshot_prefix
"""
import asyncio
import base64
import json
import subprocess
import sys
import tempfile
import time
import urllib.request

import websockets

CHROME = r"C:\Program Files\Google\Chrome\Application\chrome.exe"
URL, SCRATCH, SHOT = sys.argv[1], sys.argv[2], sys.argv[3]
PORT = 9339

STATE = """(() => {
  const sel = document.querySelector('select[aria-label="카메라 장치"]');
  const facing = document.querySelector('select[aria-label="카메라 방향"]');
  const v = document.querySelector('.camera-stage video');
  const track = v && v.srcObject && v.srcObject.getVideoTracks()[0];
  let stored = null; try { stored = localStorage.getItem('motionlab.camera-device'); } catch (e) {}
  return JSON.stringify({
    options: sel ? [...sel.options].map(o => [o.value ? 'id' : '', o.text]) : null,
    chosen: sel ? sel.value : null,
    facingDisabled: facing ? facing.disabled : null,
    mirrored: v ? v.classList.contains('mirror') : null,
    track: track ? {label: track.label, deviceId: track.getSettings().deviceId} : null,
    stored, error: (document.querySelector('.live-main .notice.error') || {}).textContent || null,
    overflow: document.documentElement.scrollWidth - window.innerWidth,
  });
})()"""


async def main():
    profile = tempfile.mkdtemp(prefix="cam-check-", dir=SCRATCH)
    chrome = subprocess.Popen([CHROME, "--headless=new", f"--remote-debugging-port={PORT}", f"--user-data-dir={profile}",
                               "--no-first-run", "--no-default-browser-check", "--use-fake-ui-for-media-stream",
                               "--use-fake-device-for-media-stream=device-count=2", "--window-size=1280,900", "about:blank"])
    try:
        for _ in range(50):
            try:
                targets = json.load(urllib.request.urlopen(f"http://127.0.0.1:{PORT}/json", timeout=1))
                page = next(t for t in targets if t["type"] == "page")
                break
            except Exception:
                time.sleep(.2)
        async with websockets.connect(page["webSocketDebuggerUrl"], max_size=50_000_000) as ws:
            counter = 0

            async def call(method, **params):
                nonlocal counter
                counter += 1
                await ws.send(json.dumps({"id": counter, "method": method, "params": params}))
                while True:
                    message = json.loads(await ws.recv())
                    if message.get("id") == counter:
                        if "error" in message:
                            raise RuntimeError(message["error"])
                        return message.get("result", {})

            async def js(expression):
                result = await call("Runtime.evaluate", expression=expression, awaitPromise=True, returnByValue=True)
                return result.get("result", {}).get("value")

            async def wait_for(expression, seconds=20):
                for _ in range(int(seconds / .25)):
                    if await js(expression):
                        return True
                    await asyncio.sleep(.25)
                return False

            async def open_camera():
                assert await wait_for("!!([...document.querySelectorAll('button')].find(b => b.textContent.includes('카메라 켜기')))"), "camera button"
                await js("[...document.querySelectorAll('button')].find(b => b.textContent.includes('카메라 켜기')).click()")
                assert await wait_for("(() => { const v = document.querySelector('.camera-stage video'); return !!(v && v.videoWidth); })()"), "video"
                await asyncio.sleep(1)

            await call("Page.enable")
            await call("Page.navigate", url=URL)
            await open_camera()
            first = json.loads(await js(STATE))
            print("after opening:", first)
            assert first["options"] and len(first["options"]) >= 3, "device list with 2 cameras + automatic"
            assert first["chosen"] == "" and first["track"]

            # choose the camera that is not in use
            other = await js("""(() => { const sel = document.querySelector('select[aria-label="카메라 장치"]');
              const v = document.querySelector('.camera-stage video'); const used = v.srcObject.getVideoTracks()[0].getSettings().deviceId;
              const pick = [...sel.options].map(o => o.value).find(id => id && id !== used);
              Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(sel, pick);
              sel.dispatchEvent(new Event('change', {bubbles: true})); return pick; })()""")
            await asyncio.sleep(2)
            second = json.loads(await js(STATE))
            print("after choosing:", second)
            assert second["track"]["deviceId"] == other, "switched to the chosen camera"
            assert second["chosen"] == other and second["stored"] == other, "chosen and remembered"
            assert second["facingDisabled"] is True and second["mirrored"] is False, "direction off, not mirrored"

            # a new visit opens the remembered camera
            await call("Page.navigate", url=URL)
            await open_camera()
            third = json.loads(await js(STATE))
            print("after reload:", third)
            assert third["track"]["deviceId"] == other and third["chosen"] == other, "remembered camera reopened"

            # the remembered camera disappears (phone app closed): falls back to automatic with a notice
            await js("localStorage.setItem('motionlab.camera-device', 'gone-device')")
            await call("Page.navigate", url=URL)
            await open_camera()
            fourth = json.loads(await js(STATE))
            print("missing device:", fourth)
            assert fourth["chosen"] == "" and fourth["stored"] is None and fourth["track"], "fallback to automatic"
            assert fourth["error"] and "기본 카메라" in fourth["error"], "fallback notice"

            # phone width
            await call("Emulation.setDeviceMetricsOverride", width=390, height=844, deviceScaleFactor=2, mobile=True)
            await asyncio.sleep(1)
            narrow = json.loads(await js(STATE))
            print("390px overflow:", narrow["overflow"])
            shot = await call("Page.captureScreenshot", format="png")
            open(SHOT + "-390.png", "wb").write(base64.b64decode(shot["data"]))
            assert narrow["overflow"] <= 0, "no horizontal overflow at 390px"
            print("ALL CHECKS PASSED")
    finally:
        chrome.terminate()


asyncio.run(main())
