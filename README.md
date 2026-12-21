# DockVellum

도면·문서 공유 워크벤치. Next.js 웹 앱, PostgreSQL, MinIO, Office·2D CAD 변환 워커를 Docker Compose로 실행합니다.

## 첫 실행

Docker Engine과 Docker Compose v2.24.4 이상이 필요합니다. 새 설치에서는 아래처럼 실행합니다.

```sh
cp .env.compose.example .env
# .env에서 POSTGRES_PASSWORD, MINIO_ROOT_PASSWORD, ADMIN_PASSWORD를 고유한 값으로 설정
docker compose up -d --build
docker compose ps -a
```

`db-init`이 스키마를 적용하고, `ADMIN_PASSWORD`가 설정돼 있으면 초기 관리자도 생성한 뒤 종료합니다. `minio-init`은 MinIO가 준비되면 버킷을 생성하고 종료합니다. 두 초기화 서비스의 종료 코드 `0`은 정상입니다. `web`이 `healthy`가 되면 <http://localhost:3000>에서 `ADMIN_EMAIL` / `ADMIN_PASSWORD`로 로그인합니다.

- 처음에 관리자 비밀번호를 비워뒀다면 `.env`에 값을 설정한 뒤 `docker compose run --rm db-init`으로 생성합니다. 같은 이메일을 다시 시드해도 기존 비밀번호를 덮어쓰지 않습니다.
- `DATABASE_URL`을 별도로 내보내지 않으면 Compose가 `postgres:5432`를 사용합니다. `POSTGRES_PASSWORD`에 URL 예약 문자를 쓰면 `DATABASE_URL`의 비밀번호 부분을 퍼센트 인코딩합니다. PostgreSQL에 주는 `POSTGRES_PASSWORD` 자체는 원문입니다.
- 로컬에서 자동 적용되는 `docker-compose.override.yml`은 웹 `3000`, MinIO API `9000`을 루프백에 게시합니다. `-f docker-compose.yml`만 지정하면 호스트 포트를 게시하지 않습니다. 로컬 포트를 바꿀 경우 `MINIO_CORS_ORIGIN`은 웹 원본(스킴·호스트·포트)과, `STORAGE_PUBLIC_ENDPOINT`는 브라우저에서 접속하는 MinIO 주소와 일치시킵니다.
- 원격 운영에서는 두 주소 모두 HTTPS로 노출합니다. 세션 쿠키는 HTTPS를 요구하고, 브라우저는 HTTPS 페이지에서 HTTP 스토리지 업로드를 차단합니다. 역방향 프록시는 서명된 업로드의 호스트·경로·쿼리를 변경하지 않아야 합니다.
- `docker compose logs web worker db-init minio-init`으로 초기화와 변환을 확인합니다. 기존 `db:push`로 만든 DB에는 마이그레이션 기록이 없습니다. 기존 볼륨을 그대로 붙이기 전에 백업하고 초기 마이그레이션을 별도로 기준선 등록해야 합니다. 빈 볼륨에만 위 첫 실행 절차를 그대로 사용합니다.

## Dokploy 배포

Artipin처럼 Dokploy가 저장소의 Dockerfile을 빌드하며, 이미지 레지스트리는 사용하지 않습니다. DockVellum은 웹·변환 워커·DB·스토리지를 함께 올리므로 Dokploy에서 **Docker Compose** 서비스를 사용합니다.

1. **General**: Git 저장소 `https://github.com/manuel71sj/DockVellum.git`, 브랜치 `deploy/dokploy`, Compose Path `./docker-compose.yml`, Compose Type `Docker Compose`. **Autodeploy**를 켜되 GitHub에 이 서비스 웹훅을 직접 등록하지 않습니다. **Isolated Deployment**를 켭니다.
2. **Environment**: **Create .env file**을 켭니다. `COMPOSE_PROFILES=minio`, 고유한 `POSTGRES_PASSWORD`, `MINIO_ROOT_PASSWORD`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`를 설정합니다. 운영에 사용할 웹 주소를 `MINIO_CORS_ORIGIN=https://dockvellum.hashcode.click`, 브라우저용 S3 주소를 `STORAGE_PUBLIC_ENDPOINT=https://dockvellum-storage.hashcode.click`로 지정합니다. 앱과 워커는 내부 `http://minio:9000`을 사용합니다. 운영 비밀 값은 Git에 넣지 않습니다.
3. **Domains**: `dockvellum.hashcode.click`을 `web:3000`, `dockvellum-storage.hashcode.click`을 `minio:9000`으로 연결합니다. 둘 다 HTTPS/Let's Encrypt를 켭니다. 별도 호스트 포트는 게시하지 않습니다.
4. **Deployments**: 이 Compose 서비스의 **Webhook URL**을 GitHub 저장소의 Actions 시크릿 `DOKPLOY_WEBHOOK_URL`로 저장합니다. Dokploy 관리자 API 키는 필요 없습니다.

배포할 커밋을 `main`에 반영한 뒤 `v<major>.<minor>.<patch>` 태그를 만들고 푸시합니다.

```sh
git fetch origin main
git tag -a v0.1.0 origin/main -m 'v0.1.0'
git push origin refs/tags/v0.1.0
```

워크플로는 새 버전 태그에서만 실행됩니다. 태그 커밋이 `main`에 속하면 `deploy/dokploy`를 그 커밋으로 fast-forward하고 웹훅을 호출합니다. 릴리스 브랜치를 직접 수정하지 않습니다. 이전 릴리스로 되돌릴 때는 롤백 변경을 `main`에 새 커밋으로 반영하고 새 버전 태그를 푸시합니다. 웹훅 응답은 배포 요청 접수이며, 배포 완료는 Dokploy의 **Deployments**와 `https://dockvellum.hashcode.click/api/health`에서 확인합니다.

## 외부 S3로 전환

외부 버킷을 먼저 만듭니다. 웹과 워커가 객체 읽기·쓰기를 할 수 있어야 하고, 웹에 객체 삭제 권한도 필요합니다. 버킷 CORS에서 **웹 원본의 `PUT`**과 업로드 요청 헤더를 허용합니다. 다음 설정만 바꾸면 재빌드 없이 전환할 수 있습니다.

| 환경변수 | AWS S3 | Cloudflare R2 |
| --- | --- | --- |
| `COMPOSE_PROFILES` | 비워 둠 | 비워 둠 |
| `STORAGE_ENDPOINT` | 비워 둠(SDK 기본 엔드포인트) | `https://<account-id>.r2.cloudflarestorage.com` |
| `STORAGE_PUBLIC_ENDPOINT` | 비워 둠 | 비워 둠 |
| `STORAGE_REGION` | 버킷 리전(예: `ap-northeast-2`) | `auto` |
| `STORAGE_FORCE_PATH_STYLE` | `false` | `true` |
| `STORAGE_BUCKET` | 준비한 버킷 이름 | 준비한 버킷 이름 |
| `STORAGE_ACCESS_KEY_ID`, `STORAGE_SECRET_ACCESS_KEY` | 해당 버킷 키 쌍 | R2 S3 API 키 쌍 |

`STORAGE_ENDPOINT`는 서버와 워커가 사용합니다. 브라우저가 별도 S3 게이트웨이를 써야 할 때만 `STORAGE_PUBLIC_ENDPOINT`를 지정합니다. 웹 앱의 URL이나 사설 컨테이너 호스트 이름을 여기에 넣지 않습니다. 기존 MinIO를 쓰고 있었다면 설정 전환 후 `docker compose --profile minio stop minio`로 기존 서비스를 중지하고 `docker compose up -d`로 웹과 워커를 재생성합니다. 전환은 기존 객체나 미리보기 캐시를 복사하지 않으므로 운영 데이터를 유지하려면 같은 키로 먼저 복사해야 합니다.

로컬 Next.js 개발은 `.env.example`을 `.env.local`로 복사하고 그 파일에 접근 가능한 DB·스토리지 주소를 설정한 뒤 `pnpm install`, `pnpm db:migrate`, `pnpm db:seed`, `pnpm dev` 순서로 실행합니다.
