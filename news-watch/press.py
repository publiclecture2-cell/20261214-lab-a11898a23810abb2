from datetime import datetime
from email.utils import parsedate_to_datetime
from html import unescape
import re
from urllib.parse import urljoin
from xml.etree import ElementTree

from watch import ROOT, fetch, item, run

SEOUL = "https://www.seoul.go.kr/news/news_report.do"
KOREA = "https://www.korea.kr"
WHITE_HOUSE = "https://www.whitehouse.gov/releases/"
SAMSUNG = "https://api.samsungmobilepress.com/press-releases/"
FINANCE = (
    "/briefing/pressReleaseList.do?repCode=A00041"
    "&repCodeType=%EC%A0%95%EB%B6%80%EB%B6%80%EC%B2%98"
)
DART = "https://dart.fss.or.kr/api/companyRSS.xml?crpCd=00126380"


def clean(value):
    return " ".join(unescape(re.sub(r"<[^>]*>", "", value)).split())


def read_matches(url, pattern):
    return re.findall(pattern, fetch(url).decode("utf-8"), re.DOTALL)


def seoul():
    pattern = (
        r'href="javascript:fnTbbsView\(\'(\d+)\'\);"[^>]*>(.*?)</a>'
        r'(?:(?!</tr>).)*?<td>\s*(\d{4}-\d{2}-\d{2})\s*</td>'
    )
    return [
        item(clean(title), date, f"{SEOUL}?nttNo={number}")
        for number, title, date in read_matches(SEOUL, pattern)
    ]


def policy_briefing(path, view):
    pattern = (
        rf'<a href="(/briefing/{view}\.do\?newsId=\d+)[^"]*"[^>]*>'
        r'\s*<span class="text">\s*<strong>(.*?)</strong>'
        r'(?:(?!</a>).)*?<span class="source">\s*<span>(\d{4}[.-]\d{2}[.-]\d{2})</span>'
    )
    return [
        item(clean(title), date.replace(".", "-"), urljoin(KOREA, link))
        for link, title, date in read_matches(urljoin(KOREA, path), pattern)
    ]


def white_house():
    pattern = (
        r'<h2[^>]*wp-block-post-title[^>]*>\s*<a href="([^"]+)"[^>]*>(.*?)</a>\s*</h2>'
        r'(?:(?!</li>).)*?<time datetime="([^"]+)"'
    )
    return [
        item(clean(title), date, link)
        for link, title, date in read_matches(WHITE_HOUSE, pattern)
    ]


def samsung():
    pattern = (
        r'<a href="(/press-releases/[^"]+)"[^>]*class="contents"[^>]*>'
        r'\s*<p class="date">(.*?)</p>\s*<p class="title">(.*?)</p>'
    )
    return [
        item(clean(title), datetime.strptime(clean(date), "%B %d, %Y").date().isoformat(),
             urljoin(SAMSUNG, link))
        for link, date, title in read_matches(SAMSUNG, pattern)
    ]


def dart():
    feed = ElementTree.fromstring(fetch(DART))
    return [
        item(entry.findtext("title"), parsedate_to_datetime(entry.findtext("pubDate")).isoformat(),
             entry.findtext("link"))
        for entry in feed.findall("./channel/item")
    ]


if __name__ == "__main__":
    run("보도자료·공시 확인", ROOT / "press-records.json", {
        "서울시 보도자료": seoul,
        "청와대 브리핑": lambda: policy_briefing("/briefing/presidentList.do", "presidentView"),
        "백악관 보도자료": white_house,
        "삼성전자 보도자료": samsung,
        "재정경제부 보도자료": lambda: policy_briefing(FINANCE, "pressReleaseView"),
        "삼성전자 공시 (DART)": dart,
    })
