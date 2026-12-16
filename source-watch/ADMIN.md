# 카드뉴스 관리자

웹앱 미리보기에서 `/admin`을 엽니다. 로컬 관리자 비밀번호는 첫 실행 때 `/workspace/.card-admin/admin-password`에 생성됩니다. 편집본은 같은 폴더의 SQLite와 이미지 폴더에 저장됩니다. Git에 올릴 코드는 비밀번호나 편집 데이터 없이도 실행할 수 있습니다.

## Cloudflare

`wrangler.toml`은 실습실 Worker 이름과 `hsl.gltr-ous.us/*` 경로를 사용합니다. 수강자료에서 주소 등록이 완료된 뒤 `wrangler d1 list`와 `wrangler r2 bucket list`로 기존 리소스를 확인합니다. 필요한 경우에만 D1과 R2를 만든 후 설정에 실제 ID와 버킷 이름을 입력합니다. 초기 D1 ID는 Wrangler의 로컬 검증용입니다.

앱 폴더에서 아래 명령으로 스키마와 Worker를 배포합니다.

```sh
bash prepare-worker.sh
wrangler d1 execute CARD_DB --remote --file=admin-schema.sql
wrangler deploy --name moondo-20261214-room-42 --secrets-file ../.card-admin/worker-secrets.env
```

Worker 비밀번호 파일은 실습실에서 공개용으로 별도 생성했으며 파일 권한은 600입니다. 편집본은 D1에 저장하고 업로드 이미지와 완성 PNG는 R2에 보관합니다. 브라우저에서 파일 URL을 열 때도 관리자 쿠키가 필요합니다.
