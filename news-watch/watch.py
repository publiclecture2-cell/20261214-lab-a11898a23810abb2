import fcntl
import json
import os
import re
import subprocess
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from html.parser import HTMLParser
from pathlib import Path
from tempfile import NamedTemporaryFile
from urllib.request import Request, urlopen
from xml.etree import ElementTree

ROOT = Path(__file__).resolve().parent
STATE = ROOT / "records.json"
INBOX = ROOT.parent / "source-watch" / "new-items.jsonl"
SUMMARIES = {
    "https://www.instagram.com/hm_son7/reel/DfSN2iRKgvn/":
        "질레트 랩스 면도기를 소개하고 LA에서 팬들과 함께한 행사 영상을 안내했다.",
    "https://x.com/elonmusk/status/2132360079894528453":
        "이미 기술적 특이점에 들어섰다고 말했다.",
}


def fetch(url):
    request = Request(url, headers={"User-Agent": "Mozilla/5.0"})
    with urlopen(request, timeout=12) as response:
        return response.read()


def item(title, published, url):
    return {"title": title, "published": published, "url": url}


def blog():
    feed = ElementTree.fromstring(fetch("https://seths.blog/feed/"))
    return [
        item(entry.findtext("title"), parsedate_to_datetime(entry.findtext("pubDate")).isoformat(),
             entry.findtext("link"))
        for entry in feed.findall("./channel/item")
    ]


def youtube():
    feed = ElementTree.fromstring(fetch(
        "https://www.youtube.com/feeds/videos.xml?channel_id=UCX6OQ3DkcsbYNE6H8uQQuVA"
    ))
    return [
        item(entry.findtext("{*}title"), entry.findtext("{*}published"), link)
        for entry in feed.findall("{*}entry")
        if "/watch?" in (link := entry.find("{*}link").attrib["href"])
    ]


class InstagramMetadata(HTMLParser):
    description = ""

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == "meta" and attrs.get("property") == "og:description":
            self.description = attrs.get("content", "")


def instagram():
    environment = os.environ.copy()
    environment.setdefault("PLAYWRIGHT_BROWSERS_PATH", "/opt/playwright-browsers")
    result = subprocess.run(
        ["node", str(ROOT / "instagram.cjs")], env=environment,
        capture_output=True, text=True, timeout=35, check=True,
    )
    posts = {}
    for row in json.loads(result.stdout):
        if not re.fullmatch(r"https://www\.instagram\.com/(?:[\w.]+/)?(?:p|reel)/[\w-]+/", row["url"]):
            continue
        code = row["url"].rstrip("/").split("/")[-1]
        date = datetime.strptime(row["date"], "%B %d, %Y").date().isoformat()
        posts[code] = item("확인 필요", date, row["url"])
    if not posts:
        raise ValueError("공개 프로필에서 날짜가 있는 게시물을 찾지 못했습니다.")
    return list(posts.values())


def add_caption(post):
    page = InstagramMetadata()
    try:
        page.feed(fetch(post["url"]).decode("utf-8", errors="replace"))
    except OSError:
        return
    caption = re.search(r" on [A-Z][a-z]+ \d{1,2}, \d{4}:\s*(.*)", page.description, re.DOTALL)
    if caption:
        lines = [line.strip(' "“”') for line in caption[1].splitlines() if line.strip()]
        if lines:
            excerpt = next((line for line in lines if len(line.split()) >= 5), lines[0])
            post["title"] = SUMMARIES.get(post["url"], " ".join(excerpt.split()[:20]))


class XCheckError(ValueError):
    def __init__(self, message, snapshot):
        super().__init__(message)
        self.snapshot = snapshot


def x_posts():
    command = ["lab-x-watch", "elonmusk"]
    try:
        result = subprocess.run(command, check=True, capture_output=True, text=True, timeout=15)
    except subprocess.TimeoutExpired:
        result = subprocess.run(command, check=True, capture_output=True, text=True, timeout=25)
    snapshot = json.loads(result.stdout)
    check = {key: snapshot.get(key) for key in ("status", "checkedAt", "lastSuccessAt", "stale")}
    if check["status"] != "ready" or check["stale"]:
        raise XCheckError(f"중앙 수집 상태: {check['status']}", check)
    try:
        checked = datetime.fromisoformat(check["checkedAt"].replace("Z", "+00:00"))
        if checked.tzinfo is None:
            raise ValueError()
    except (AttributeError, ValueError):
        raise XCheckError("중앙 수집 확인 시각을 읽지 못했습니다.", check) from None
    if datetime.now(timezone.utc) - checked > timedelta(hours=24):
        raise XCheckError("중앙 수집 기록이 24시간보다 오래됐습니다.", check)
    posts = [
        {**item(SUMMARIES.get(post["url"], " ".join(
            (post.get("text") or post.get("title") or "확인 필요").split()[:20]
        )), post["published"], post["url"]),
         "text": post.get("text", ""), "collector_title": post.get("title", "")}
        for post in snapshot["items"]
    ]
    return posts, check


def load(state):
    try:
        records = json.loads(state.read_text(encoding="utf-8"))
        if not isinstance(records, dict) or not all(
            isinstance(record, dict) and isinstance(record.get("seen"), list)
            and all(isinstance(url, str) for url in record["seen"])
            for record in records.values()
        ):
            raise ValueError("기록 형식 오류")
        return records
    except (OSError, ValueError):
        print("이전 기록을 읽을 수 없어 이번에 읽은 목록부터 다시 기록합니다.")
        return {}


def identity(url):
    if url.startswith("https://www.instagram.com/"):
        return "instagram:" + url.rstrip("/").split("/")[-1]
    return url


def append_new_items(entries):
    INBOX.parent.mkdir(parents=True, exist_ok=True)
    with INBOX.open("a+", encoding="utf-8") as inbox:
        fcntl.flock(inbox, fcntl.LOCK_EX)
        inbox.seek(0)
        known = set()
        for line in inbox:
            try:
                known.add(identity(json.loads(line)["url"]))
            except (ValueError, KeyError, TypeError, AttributeError):
                continue
        for entry in entries:
            key = identity(entry["url"])
            if key not in known:
                inbox.write(json.dumps(entry, ensure_ascii=False) + "\n")
                known.add(key)
        inbox.flush()
        os.fsync(inbox.fileno())


def run(name, state, sources):
    print(f"[{name}]")
    records = load(state)
    entries = []
    with ThreadPoolExecutor() as workers:
        jobs = {name: workers.submit(collect) for name, collect in sources.items()}
        for name, job in jobs.items():
            previous = records.get(name, {"seen": []})
            check = None
            try:
                result = job.result()
                if isinstance(result, tuple):
                    result, check = result
                ordered = sorted(result, key=lambda post: post["published"], reverse=True)
                unique = {}
                for post in ordered:
                    unique.setdefault(identity(post["url"]), post)
                posts = list(unique.values())
                if not posts and check is None:
                    raise ValueError("게시물 목록이 비어 있습니다.")
            except (OSError, ValueError, KeyError, subprocess.SubprocessError,
                    ElementTree.ParseError) as error:
                status = "연결 필요" if isinstance(error, ConnectionError) else "확인 실패"
                print(f"{name} | {status} ({error})")
                records[name] = {**previous, "status": status, "error": str(error)}
                if isinstance(error, XCheckError):
                    records[name]["central_check"] = error.snapshot
                continue
            if not posts:
                records[name] = {**previous, "status": "확인", "recent": [], "central_check": check}
                continue
            seen = {identity(url) for url in previous["seen"]}
            latest_date = previous.get("latest", {}).get("published", "")[:10]
            new = [
                post for post in posts
                if identity(post["url"]) not in seen and post["published"][:10] >= latest_date
            ]
            report = new if seen else posts[:1]
            if name == "손흥민 인스타그램":
                for post in report or posts[:1]:
                    add_caption(post)
            latest = posts[0]
            if latest["title"] == "확인 필요" and latest["url"] == previous.get("latest", {}).get("url"):
                latest = previous["latest"]
            records[name] = {"status": "확인", "latest": latest,
                             "seen": sorted(seen | {post["url"] for post in posts})}
            records[name]["recent"] = posts
            if check is not None:
                records[name]["central_check"] = check
            if seen:
                entries.extend({
                    "source": name,
                    "title": post["title"],
                    "published": post["published"],
                    "url": post["url"],
                } for post in new)
            for post in report:
                print(f"{name} | {post['title']} | {post['published']} | {post['url']}")
    append_new_items(entries)
    with NamedTemporaryFile(mode="w", encoding="utf-8", dir=ROOT, delete=False) as output:
        json.dump(records, output, ensure_ascii=False, indent=2)
        output.write("\n")
    Path(output.name).replace(state)


if __name__ == "__main__":
    run("소셜·블로그 확인", STATE, {
        "세스 고딘 블로그": blog,
        "손흥민 인스타그램": instagram,
        "미스터비스트 유튜브": youtube,
        "일론 머스크 X": x_posts,
    })
