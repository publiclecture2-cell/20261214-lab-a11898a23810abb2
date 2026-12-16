# 부산오페라하우스 모션 카드뉴스

30초 무음 영상입니다. `layout.json`에 영상에 사용한 문구와 좌표, 크기, 색상을 보관했습니다. `timeline.js`의 `timeline`에서 컷의 시간과 배경의 이동 방향, 제목과 본문 등장 시점을 수정할 수 있습니다. 배경 원본은 `../card-news/assets/`에 있습니다. `caption.txt`의 게시 문구에 기사 출처가 들어 있습니다.

8080 뉴스룸을 켠 상태에서 `/motion/render.html`을 열면 제작 캔버스를 확인할 수 있습니다. 필요한 도구는 이 폴더에서 `npm ci`로 설치합니다. 실습실의 Chromium을 사용할 때는 `PLAYWRIGHT_BROWSERS_PATH=/opt/playwright-browsers`를 지정합니다. 내보낸 동영상 파일은 실습실에 보관합니다.

```sh
npm ci
PLAYWRIGHT_BROWSERS_PATH=/opt/playwright-browsers npm run render
```

브라우저, FFmpeg 또는 미리보기 주소가 기본값과 다르면 `MOTION_CHROMIUM`, `MOTION_FFMPEG`, `MOTION_PREVIEW` 환경변수를 지정합니다. 내보내기는 같은 폴더에 `busan-opera.mp4`와 `poster.jpg`를 만듭니다.

## 별도 수정 영상

`render-revised.html`과 `timeline-revised.js`가 새 영상의 원본입니다. `titleStagger`에서 제목 줄 간격을, `numberPulse`에서 숫자의 확대 폭과 길이를 바꿉니다. 아래 명령은 이전 MP4와 제작 타임라인을 그대로 두고 `busan-opera-revised.mp4`를 생성합니다.

```sh
PLAYWRIGHT_BROWSERS_PATH=/opt/playwright-browsers npm run render:revised
```

[Hyperframes](https://github.com/heygen-com/hyperframes)의 HTML 프레임 렌더링 방식과 [GSAP 타임라인 스킬](https://github.com/greensock/gsap-skills)의 시간 배치 방식을 검토했습니다. 기존 저장본의 글꼴과 배치를 그대로 읽는 Canvas 렌더러를 이어 쓰고 Playwright와 FFmpeg로 내보냅니다.
