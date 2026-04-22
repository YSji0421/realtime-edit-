# Step 1 구현 세부 계획

## 1. 사전 결정 사항 (사용자 확인 필요)

| 항목 | 제안 | 대안 | 사유 |
|---|---|---|---|
| 언어 | **TypeScript** | JS | 프론트가 TS, 타입 공유·DX 일관 |
| 모듈 | **ESM** (`"type": "module"`) | CJS | 프론트·`y-websocket` ESM |
| HTTP 프레임워크 | **Express** | 내장 `http` | Step 4~5에서 REST 라우트가 반드시 들어옴. 지금 넣으면 라우터·미들웨어 재작업 불필요 |
| Dev runner | **tsx watch** | ts-node, nodemon+ts-node | 설정 없이 TS 직접 실행, 속도 빠름 |
| 포트 | **1234** | 3001 | y-websocket 관례 (`WebsocketProvider` 기본 예제 포트) |
| 패키지 매니저 | **npm** | pnpm | 프론트가 package-lock 사용 |

## 2. 디렉토리·파일 구조

```
backend/
  .env.example
  .gitignore
  package.json
  tsconfig.json
  src/
    server.ts        # HTTP+Express 서버, /health 라우트
    config/env.ts    # dotenv 로드 + 검증 (PORT, MONGO_URI, MONGO_DB)
```

- Step 1 완료 시점에는 `env.ts`가 `PORT`만 실제 사용, `MONGO_*`는 선언만 (Step 4에서 사용).
- `ws`, `y-websocket`, `yjs`, `mongodb`는 package.json에 **설치만**, import하지 않음 (Step 2+에서 실사용).

## 3. 작업 순서

1. `backend/package.json` 생성
   - `"type": "module"`, `scripts`: `dev`(tsx watch), `build`(tsc), `start`(node dist/server.js)
   - deps: `express`, `ws`, `y-websocket`, `yjs`, `mongodb`, `dotenv`
   - devDeps: `typescript`, `tsx`, `@types/node`, `@types/express`, `@types/ws`
2. `backend/tsconfig.json` 생성
   - `target: ES2022`, `module: NodeNext`, `moduleResolution: NodeNext`, `strict: true`, `outDir: dist`, `rootDir: src`
3. `backend/.gitignore` (node_modules, dist, .env)
4. `backend/.env.example` 작성 (`PORT=1234`, `MONGO_URI=`, `MONGO_DB=`)
5. `backend/src/config/env.ts` — `dotenv.config()` 후 `process.env` 읽기, PORT 없으면 `1234`
6. `backend/src/server.ts` — Express 앱, `GET /health` → `{ status: "ok" }` 200, `app.listen(PORT)`
7. `cd backend && npm install`

## 4. 테스트 기준 (이 단계 완료 조건)

- `npm run dev` 실행 → 콘솔에 `Server listening on :1234` 출력, 에러 없음
- 다른 터미널에서 `curl http://localhost:1234/health` → HTTP 200, `{"status":"ok"}`
- 파일 수정 시 tsx watch가 재기동 확인

## 5. 이 단계에서 하지 않을 것 (의도적 제외)

- WebSocket 바인딩 (Step 2)
- MongoDB 연결 (Step 4)
- Redis 관련 일체 (Step 7)
- Dockerfile, CI 설정, ESLint/Prettier (제안서·후속 Step에 없음)
- 로깅 라이브러리(winston 등) — 현재는 `console.log`면 충분
