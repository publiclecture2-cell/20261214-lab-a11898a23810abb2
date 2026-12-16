import fcntl
import json
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta
from pathlib import Path
from tempfile import NamedTemporaryFile
from zoneinfo import ZoneInfo

APP = Path(__file__).resolve().parent
WATCH = APP.parent / "news-watch"
STATE = APP / "check-status.json"
SEOUL = ZoneInfo("Asia/Seoul")
WORKERS = {"소셜·블로그": "watch.py", "보도자료·공시": "press.py"}


def next_check(now):
    local = now.astimezone(SEOUL)
    if local.hour < 9:
        return local.replace(hour=9, minute=0, second=0, microsecond=0)
    if local.hour >= 21:
        return (local + timedelta(days=1)).replace(hour=9, minute=0, second=0, microsecond=0)
    return local.replace(minute=0, second=0, microsecond=0) + timedelta(hours=1)


def read_status():
    try:
        return json.loads(STATE.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


def save_status(status):
    with NamedTemporaryFile(mode="w", encoding="utf-8", dir=APP, delete=False) as file:
        json.dump(status, file, ensure_ascii=False, indent=2)
        file.write("\n")
    Path(file.name).replace(STATE)


def run_worker(script):
    try:
        result = subprocess.run(
            [sys.executable, "-B", str(WATCH / script)],
            capture_output=True, text=True, timeout=120,
        )
        detail = (result.stdout + result.stderr).strip()
        print(detail, flush=True)
        return {"status": "완료" if result.returncode == 0 else "확인 실패",
                **({"error": detail or f"종료 코드 {result.returncode}"} if result.returncode else {})}
    except (OSError, subprocess.TimeoutExpired) as error:
        return {"status": "확인 실패", "error": str(error)}


def check(slot=None):
    with (APP / ".check.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        status = read_status()
        if slot and status.get("last_slot") == slot.isoformat():
            return
        started = datetime.now(SEOUL).isoformat(timespec="seconds")
        save_status({**status, "running": True, "started": started})
        with ThreadPoolExecutor(max_workers=len(WORKERS)) as pool:
            jobs = {name: pool.submit(run_worker, script) for name, script in WORKERS.items()}
            results = {name: job.result() for name, job in jobs.items()}
        save_status({
            "started": started, "finished": datetime.now(SEOUL).isoformat(timespec="seconds"),
            "last_slot": slot.isoformat() if slot else status.get("last_slot"),
            "running": False, "workers": results,
        })


def serve():
    target = next_check(datetime.now(SEOUL))
    while True:
        delay = (target - datetime.now(SEOUL)).total_seconds()
        if delay > 0:
            time.sleep(min(delay, 30))
            continue
        if delay > -60:
            check(target)
        target = next_check(datetime.now(SEOUL))


if __name__ == "__main__":
    check()
