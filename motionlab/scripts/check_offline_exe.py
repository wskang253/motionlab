"""Check a built 완전 오프라인판 folder before zipping/publishing (2026-11-14).

Starts MotionLabOffline.exe on a separate port with a throwaway data folder, then checks: /version equals the exported
build id, health (models), closed sign-up/login, the Host and cross-site guards, the new screen texts in the exported
web files, one real upload analysis (plate path, exercise "auto" recognised first) and that nothing was written into the program folder. Stops the EXE.
Since 2026-12-07 also: the API key file is DPAPI-protected, the page build id equals /version, the two record .cmd files,
the log file in the data folder, the count model fingerprint, and an EXE backup + restore into a new folder after it closed.

    backend\\.venv\\Scripts\\python.exe -X utf8 scripts/check_offline_exe.py <MotionLabOffline folder> <data dir> <video> [port]

The data dir must not exist yet (it is created by the EXE). Video: a labelled side-view set, e.g. dataset squat stu10_70.
"""
import json
import subprocess
import sys
import time
import urllib.error
import urllib.request
import uuid
from pathlib import Path

folder, data, video = (Path(value).resolve() for value in sys.argv[1:4])
# The plate rules the EXE must report: the version in the source it was built from (was a fixed string, stale after 1.5.0).
import re
PLATE_RULES = re.search(r'^RULES_VERSION = "([^"]+)"', (Path(__file__).resolve().parents[1] / 'backend' / 'app' / 'plate.py')
                        .read_text(encoding='utf-8'), re.M).group(1)
COUNT_MODEL = re.search(r'^VERSION = "([^"]+)"', (Path(__file__).resolve().parents[1] / 'backend' / 'app' / 'stgcn.py')
                        .read_text(encoding='utf-8'), re.M).group(1)  # joint path: team ST-GCN/TCN must be in use
port = int(sys.argv[4]) if len(sys.argv) > 4 else 47399
base = f"http://127.0.0.1:{port}"
assert (folder / "MotionLabOffline.exe").is_file(), folder
assert not data.exists(), f"data dir must be new: {data}"
assert video.is_file(), video
results = {}


def request(path, *, method="GET", body=None, headers=None, timeout=30):
    req = urllib.request.Request(base + path, data=body, method=method, headers=headers or {})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as response:
            return response.status, response.read()
    except urllib.error.HTTPError as error:
        return error.code, error.read()


def check(name, ok, detail=""):
    results[name] = {"ok": bool(ok), "detail": detail}
    print(("PASS " if ok else "FAIL ") + name + (f"  {detail}" if detail else ""), flush=True)


log_path = data.parent / f"{data.name}-exe.log"
log_file = log_path.open('wb')
exe = subprocess.Popen([str(folder / "MotionLabOffline.exe"), "--port", str(port), "--data", str(data), "--no-browser"],
                       stdout=log_file, stderr=subprocess.STDOUT, creationflags=subprocess.CREATE_NEW_PROCESS_GROUP)
started = time.time()
try:
    for _ in range(360):
        try:
            status, raw = request("/version", timeout=2)
            if status == 200:
                break
        except OSError:
            pass
        if exe.poll() is not None:
            raise SystemExit(f"EXE exited early with {exe.returncode}: {log_path.read_text(encoding='utf-8', errors='replace')[-2000:]}")
        time.sleep(.5)
    else:
        raise SystemExit("EXE did not answer /version in 180 s")
    build = (folder / "web" / "offline-build.txt").read_text(encoding="utf-8").strip()
    check("version", json.loads(raw).get("build") == build, f"{json.loads(raw)} ready after {time.time() - started:.0f} s")
    for _ in range(240):
        health = json.loads(request("/api/health")[1])
        if health.get("model_ready") and health.get("plate_ready"):
            break
        time.sleep(.5)
    check("health", health.get("status") == "ok" and health.get("model_ready") and health.get("plate_ready"),
          f"{health.get('model_status', '')[:60]} version {health.get('version')}")
    check("signup/login closed", request("/api/auth/login", method="POST", body=b"{}", headers={"Content-Type": "application/json"})[0] == 404)
    user = json.loads(request("/api/auth/me")[1]).get("user") or {}
    check("local user", "이 PC" in (user.get("display_name"), user.get("name")) or user.get("username") == "local",
          json.dumps({k: user.get(k) for k in ("username", "display_name", "name")}, ensure_ascii=False))
    check("host guard", request("/api/health", headers={"Host": f"evil.example:{port}"})[0] == 403)
    check("cross-site guard", request("/api/sessions/upload", method="POST", body=b"", headers={"Origin": "http://evil.example"})[0] == 403)
    # AI 설명 API key typed into the app (2026-12-01): saved in the data folder, only the last 4 characters come back.
    fake = "exe-check-placeholder-value-ABCD"  # not a real key (no provider prefix)
    json_headers = {"Content-Type": "application/json"}
    first = json.loads(request("/api/ai-key")[1])
    saved_status, saved_raw = request("/api/ai-key", method="PUT", body=json.dumps({"key": fake}).encode(), headers=json_headers)
    saved = json.loads(saved_raw)
    key_file = data / ".openai-key"
    # 2026-12-07 (RV-04): kept with Windows DPAPI for this user, never as plain text
    raw_key = key_file.read_bytes() if key_file.is_file() else b""
    stored = raw_key.startswith(b"MotionLabKey:dpapi:1\0") and fake.encode() not in raw_key
    gone = json.loads(request("/api/ai-key", method="DELETE")[1])
    check("api key input", first.get("editable") is True and saved_status == 200 and saved.get("source") == "app"
          and saved.get("hint") == "…ABCD" and fake not in saved_raw.decode("utf-8") and stored
          and not key_file.exists() and gone.get("saved") is False,
          json.dumps({"first": first, "saved": saved, "after_delete": gone}, ensure_ascii=False))
    texts = {"카메라 장치": False, "자동 (방향 기준)": False, "에서만 따라갔어요": False, "관절 움직임으로 센 횟수를 기록했어요": False,
             "API 키 입력": False, "자동 인식": False, "종목 바꾸기": False,
             "기준 영상과 다른 점": False, "원판과 가장 가까움": False, "새 버전 확인": False, "기록_백업.cmd": False}
    stamp = build.split("+")[1].split("-offline")[0]
    page_ids = set()
    for script in (folder / "web" / "_next").rglob("*.js"):
        content = script.read_text(encoding="utf-8", errors="ignore")
        for text in texts:
            texts[text] = texts[text] or text in content
        page_ids.update(re.findall(r"\d+\.\d+\.\d+\+" + re.escape(stamp) + r"-offline(?:-cuda)?", content))
    check("new screen texts in the export", all(texts.values()), json.dumps(texts, ensure_ascii=False))
    # the page's own build id (footer, update notice) must equal /version, or the update notice never goes away
    check("page build id", page_ids == {build}, f"{sorted(page_ids)}")
    tools = {name: (folder / name).read_text(encoding="utf-8") if (folder / name).is_file() else ""
             for name in ("기록_백업.cmd", "기록_복원.cmd")}
    check("record tool files", "--backup-records" in tools["기록_백업.cmd"]
          and '--restore-records "%~1" --replace-current' in tools["기록_복원.cmd"], json.dumps(list(tools)))

    boundary = uuid.uuid4().hex
    parts = []
    # exercise "auto" (종목 자동 인식, 2026-12-03): the squat video must be recognised as squat before the analysis
    for name, value in (("exercise", "auto"), ("title", "offline check"), ("plate_options", json.dumps({"plate_mm": 450}))):
        parts.append(f'--{boundary}\r\nContent-Disposition: form-data; name="{name}"\r\n\r\n{value}\r\n'.encode())
    parts.append(f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="{video.name}"\r\nContent-Type: video/mp4\r\n\r\n'.encode()
                 + video.read_bytes() + b"\r\n")
    parts.append(f"--{boundary}--\r\n".encode())
    status, raw = request("/api/sessions/upload", method="POST", body=b"".join(parts),
                          headers={"Content-Type": f"multipart/form-data; boundary={boundary}"}, timeout=120)
    session = json.loads(raw).get("session", {}) if status == 201 else {}
    check("upload accepted", status == 201, f"HTTP {status}")
    began = time.time()
    detail = {}
    while session and time.time() - began < 900:
        detail = json.loads(request(f"/api/sessions/{session['id']}")[1])
        if detail["session"]["status"] in ("completed", "failed", "needs_selection", "cancelled"):
            break
        time.sleep(2)
    analysis = detail.get("analysis") or {}
    check("analysis completed", detail.get("session", {}).get("status") == "completed",
          f"{detail.get('session', {}).get('status')} in {time.time() - began:.0f} s")
    recognised = detail.get("session", {})
    check("exercise auto", recognised.get("exercise") == "squat" and (recognised.get("exercise_detection") or {}).get("source") == "model",
          json.dumps({"exercise": recognised.get("exercise"), "detection": recognised.get("exercise_detection")}, ensure_ascii=False))
    plate = analysis.get("plate") or {}
    check("plate result", analysis.get("count_source") == "plate" and analysis.get("rules_version") == PLATE_RULES,
          f"reps {analysis.get('rep_count')} source {analysis.get('count_source')} rules {analysis.get('rules_version')} "
          f"tracking {plate.get('tracking_ratio')}")
    count_model = analysis.get("count_model") or {}
    check("joint count model", count_model.get("version") == COUNT_MODEL
          and re.fullmatch(r"[0-9a-f]{64}", str(count_model.get("sha256") or "")) is not None,  # RV-03 verified file
          f"{count_model.get('version')} sha256 {str(count_model.get('sha256'))[:12]} (rule counter {count_model.get('rule_rep_count')})")
    results["rep_count"] = analysis.get("rep_count")
finally:
    exe.terminate()
    try:
        exe.wait(timeout=20)
    except subprocess.TimeoutExpired:
        exe.kill()
        exe.wait(timeout=20)
    log_file.close()
check("program folder has no data", not (folder / "_internal" / "data").exists())
# 2026-12-07: errors and analysis lines are kept in <data>/logs/motionlab.log
log_text = (data / "logs" / "motionlab.log").read_text(encoding="utf-8", errors="replace") if (data / "logs" / "motionlab.log").is_file() else ""
check("log file", "Ready after" in log_text and "Analysis " in log_text, f"{len(log_text)} characters")
# Backup and restore with the EXE itself, after it was closed (same options as 기록_백업.cmd / 기록_복원.cmd)
archive, restored = data.parent / f"{data.name}-backup.tar.gz", data.parent / f"{data.name}-restored"
transfer = [subprocess.run([str(folder / "MotionLabOffline.exe"), "--port", str(port), "--data", str(target), option, str(archive)],
                           capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=300, stdin=subprocess.DEVNULL)
            for target, option in ((data, "--backup-records"), (restored, "--restore-records"))]
check("record backup and restore", all(run.returncode == 0 for run in transfer) and (restored / "motionlab.sqlite3").is_file()
      and not (restored / ".openai-key").exists(), " | ".join(run.stdout.strip().splitlines()[0] if run.stdout.strip() else
                                                               f"exit {run.returncode}" for run in transfer))
out = data.parent / f"{data.name}-check.json"
out.write_text(json.dumps(results, ensure_ascii=False, indent=1), encoding="utf-8")
failed = [name for name, value in results.items() if isinstance(value, dict) and not value["ok"]]
print("ALL CHECKS PASSED" if not failed else f"FAILED: {failed}", flush=True)
sys.exit(1 if failed else 0)
