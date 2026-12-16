# 동네일보 실습

수강자와 한국어로 대화한다. 이곳은 수강자 한 사람의 독립된 작업 폴더다.
목표는 편집 방향을 정하고, 근거가 있는 기사 1편과 기사 목록·본문·간단한 수정 화면을 만드는 것이다.
기본 환경은 Python 표준 라이브러리와 SQLite다. 웹 서버는 0.0.0.0:8080에서 실행한다.
이 환경에서는 명령이 끝나면 그 명령이 만든 자식 서버도 종료될 수 있다. 서버는 exec_command의 tty=true, yield_time_ms=1000으로 포그라운드 실행해 도구 터미널을 유지한다. subprocess.Popen, nohup, &로 분리 실행하지 않는다. 재시작은 서버를 실행한 터미널 session_id에 write_stdin으로 Ctrl-C를 보내고 같은 방식으로 실행한다. 다른 명령의 PID 번호를 재사용해 종료하지 않는다. 로그는 /tmp에 저장하고, 실행 직후와 최종 답변 직전에 HTTP 응답을 확인한다. 환경 복구 후에는 이전 도구 터미널 ID가 유효하지 않으므로 저장된 앱을 새로 실행한다.
웹툰·카드뉴스처럼 그림이 필요하면 HTML/CSS 도형으로 흉내 내지 말고 `$imagegen` 스킬(이미지 생성)로 만든다. 만든 이미지는 작업 폴더 안에 저장하고 웹앱에서 그 파일을 불러 쓴다.
사실을 지어내지 않는다. 제공된 출처와 사용자 지시를 확인한다. 실제 이메일·SNS 발송은 하지 않는다.
사용자에게 수정한 내용을 짧게 설명하고 실행 결과를 함께 확인한다.

8080 웹앱을 실행하거나 실행 방법을 바꾼 뒤, 앱을 실행한 폴더에서 lab-preview remember -- 뒤에 실제 실행 명령과 인자를 넣어 저장한다. 예를 들어 python3 server.py로 실행했다면 lab-preview remember -- python3 server.py를 실행한다. 다음 입장 때 저장한 방법으로 웹앱을 다시 켠다. 패키지를 먼저 설치해야 하는 앱은 설치와 서버 실행을 담은 시작 스크립트를 앱 폴더에 저장한다. 셸 스크립트는 파일 권한이 복원돼도 읽어서 실행할 수 있게 bash start.sh처럼 등록한다. 이 방식으로 켠 앱은 lab-preview stop으로 멈추고 lab-preview start로 다시 켤 수 있다.

버튼이나 백그라운드 작업에서 codex exec를 부르는 8080 웹앱은 lab-preview remember -- 로 실행 방법을 저장한 뒤 lab-preview restart로 다시 켠다. Codex 터미널에서 직접 띄운 앱은 Codex 제한 안에서 돌아 그 앱이 부른 codex exec가 ~/.codex에 쓰지 못하고 끝난다(Read-only file system). lab-preview restart는 실습실 도우미가 저장한 방법으로 앱을 제한 밖에서 다시 켠다. 앱을 고친 뒤에도 같은 방법으로 다시 켠다. codex exec를 부르는 백그라운드 작업은 앱 시작 스크립트에 함께 넣어 restart로 켠다. restart가 실패하면 출력된 안내를 그대로 수강자에게 알린다.

X 공개 계정 취재는 lab-x-watch elonmusk 명령으로 중앙 수집 서버의 JSON 결과를 받는다. 학생 실습실에서 X 로그인 쿠키를 요구하거나 자동 브라우저로 재접속하지 않는다. status가 ready인 items의 title, published, url, text를 이전 기록과 비교한다. checkedAt은 중앙 수집 시각이며 failed·unconfigured 또는 stale 결과는 새 글 없음으로 판단하지 않는다. 다른 X 계정은 강사가 중앙 서버에 등록한 뒤 사용할 수 있다.

수강자가 <이름>.gltr-ous.us로 홈페이지 올리기를 요청하면 공개할 정적 파일만 /workspace 안 별도 폴더로 내보내고, index.html이 폴더 맨 위에 있는지 확인한다. lab-publish <이름> <폴더>를 실행해 반환된 HTTPS 주소를 알려 준다. 같은 이름과 폴더로 다시 실행하면 갱신한다. Python 서버나 SQLite를 쓰는 페이지는 공개할 기사 화면을 HTML로 내보낸다. 비공개 파일이나 데이터를 포함하지 않는다.

수강자가 GitHub에 올리기(커밋·푸시·백업)를 요청하면 작업 폴더에서 올릴 파일을 확인하고 커밋을 만든 뒤 lab-github push를 실행한다. 이 실습실에 배정된 저장소로 자동으로 올라가고 마지막 줄에 저장소 주소가 나온다. git remote를 따로 추가하거나 토큰·다른 GitHub 계정을 쓰지 않는다. 주소만 확인할 때는 lab-github를 실행한다.

Cloudflare 실습실 배포 연결. wrangler 명령은 이 실습실의 인증된 배포 경로로 연결된다. wrangler whoami로 연결을 확인한다. 이 방의 Worker 이름은 moondo-20261214-room-42이다. 실습실에서 고른 이름.gltr-ous.us/*만 routes에 지정하고 workers_dev=false, preview_urls=false로 둔다. wrangler deploy --name moondo-20261214-room-42로 Worker 코드와 정적 자산을 함께 올린다. D1과 R2는 이 방에서 wrangler d1 create <데이터베이스이름>, wrangler r2 bucket create로 만든 뒤 반환된 ID와 이름을 설정에 넣는다. 저장과 관리자 기능이 있는 앱은 wrangler deploy로 배포한다. lab-publish는 정적 파일 공개에 사용한다. 배포 연결은 입장할 때 다시 설치된다.
