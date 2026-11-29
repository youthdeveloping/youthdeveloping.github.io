# YouthDeveloper Google 로그인 설정

Google 로그인 백엔드 라우트는 Cloudflare Worker `web`에 배포되어 있어. 실제 인증을 활성화하려면 아래 OAuth 설정이 필요해.

## 1. Google Cloud Console

1. Google Cloud Console에서 프로젝트를 선택하거나 새 프로젝트를 만들어.
2. Google Auth Platform의 브랜딩/동의 화면에서 앱 이름을 `YouthDeveloper`로 설정해.
3. 사용자 유형은 실제 운영 정책에 맞게 선택하고, 테스트 중에는 사용할 계정을 테스트 사용자로 등록해.
4. 클라이언트 만들기에서 애플리케이션 유형을 **웹 애플리케이션**으로 선택해.
5. 승인된 JavaScript 원본에 `https://youthdeveloping.github.io`를 추가해.
6. 승인된 리디렉션 URI에 아래 주소를 정확히 추가해.

```
https://web.youthdeveloper-github.workers.dev/api/auth/google/callback
```

## 2. Cloudflare Worker secrets

Cloudflare 대시보드 → Workers & Pages → `web` → Settings → Variables and Secrets에서 아래 두 항목을 **Secret** 유형으로 추가해.

- `GOOGLE_CLIENT_ID`: Google Cloud에서 발급된 OAuth Client ID
- `GOOGLE_CLIENT_SECRET`: Google Cloud에서 발급된 Client Secret

기존 `URL_SHORT_KEY`와 KV 바인딩은 그대로 유지해야 해. Client Secret은 HTML, JavaScript, GitHub 저장소에 넣으면 안 돼.

## 3. 동작 방식

- Google OAuth 2.0 Authorization Code 흐름을 사용해.
- 무작위 state 값을 KV에 10분간 저장하고 콜백에서 검증한 뒤 재사용을 막아.
- Google에서 인증된 이메일과 고유 subject를 확인해 계정을 찾거나 새 계정을 생성해.
- 기존 닉네임/비밀번호 로그인과 같은 채팅 계정 저장소 및 토큰 체계를 사용해.
- 기존 로컬 계정은 이메일이나 닉네임만 같다는 이유로 자동 병합하지 않아. 계정 연결 기능은 별도의 소유권 확인 절차가 필요해.

## 4. 확인

두 Secret을 저장한 뒤 다음 주소로 접속해 Google 계정 선택 화면이 열리는지 확인해.

`https://youthdeveloping.github.io/account/`

Google 동의 화면이 게시 전 테스트 상태라면 등록된 테스트 사용자만 로그인할 수 있어.
