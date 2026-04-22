# Step 2 구현 세부 계획

**목표**: y-websocket 서버 구동 + 프론트 Tiptap 에디터를 Yjs로 연결해, 두 브라우저 탭에서 동시 편집이 즉시 동기화·자동 병합되는 것을 end-to-end로 확인.

관련 요구사항: 제안서 1(실시간 동기화), 2(CRDT 충돌 해결).

---

## 1. 사전 결정 사항

| 항목 | 제안 | 대안 | 사유 |
|---|---|---|---|
| WS 서버 유틸 | **`y-websocket/bin/utils`의 `setupWSConnection`** | 직접 구현 | 공식 제공, Yjs sync/awareness 프로토콜 자동 처리. 제안서가 지정한 스택 |
| HTTP↔WS 결합 | **`http.createServer(app)` + `WebSocketServer({ noServer: true })`의 `upgrade` 핸들러** | 별도 포트로 WS 분리 | 기존 Express 서버(Step 1)의 포트 1234를 그대로 공유, 인프라 1개로 유지 |
| Room 식별 | **URL pathname = `documentId`** (예: `ws://localhost:1234/<id>`) | 쿼리스트링, 헤더 | `setupWSConnection`의 기본 동작이 pathname 기반 room 분리 |
| 프론트 WS URL 설정 | **`VITE_WS_URL` env var (`frontend/.env`)** | 하드코딩 | Vite 관례, 배포 환경 전환 용이 |
| 문서 초기 텍스트 | **빈 문서로 시작** | 기존 `initialHTML` 유지 | 두 탭이 동시에 접속하며 각자 초기값을 주입하면 중복 발생. Yjs가 비어있으면 그대로 빈 상태에서 협업 시작 |
| 협업 커서 UI | **Step 2에선 기존 mock `CollaboratorCursor` 그대로 방치** | 지금 제거 | Step 3에서 `CollaborationCursor` 확장으로 교체 예정. 범위 분리 |
| history 확장 | **`StarterKit.configure({ history: false })`** | — | Yjs `Collaboration`이 UndoManager를 제공하므로 StarterKit 기본 history와 충돌. Tiptap 공식 가이드 |

---

## 2. 백엔드 변경

**파일**: [backend/src/server.ts](backend/src/server.ts)

- `app.listen(...)` → `http.createServer(app).listen(...)` 로 교체해 HTTP 서버 인스턴스를 변수로 확보.
- `ws` 패키지의 `WebSocketServer({ noServer: true })` 생성.
- `server.on('upgrade', (req, socket, head) => wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws, req)))` 로 업그레이드 위임.
- `wss.on('connection', (ws, req) => setupWSConnection(ws, req))` — `setupWSConnection`이 `req.url`에서 room 이름을 뽑아 Y.Doc 인스턴스를 in-memory로 생성·관리.
- 기존 `/health` 라우트는 유지.

**의존성 확인**: `ws`, `y-websocket`, `yjs`는 Step 1에서 이미 설치됨.

**`setupWSConnection` 로딩 방식**: `y-websocket/bin/utils`는 CJS 배포이므로 ESM `import`가 실패할 가능성이 매우 높다. 시간 낭비를 피하기 위해 **처음부터 `createRequire`로 로드**한다.

```ts
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { setupWSConnection } = require("y-websocket/bin/utils");
```

`createRequire`도 실패할 경우에만 폴백으로 해당 파일을 복사해 `backend/src/yjs-utils.ts`로 이식(몇십 줄 수준).

---

## 3. 프론트엔드 변경

### 3.1 의존성 설치
[frontend/package.json](frontend/package.json)에 추가:
- `yjs`
- `y-websocket`
- `@tiptap/extension-collaboration`
- `@tiptap/extension-collaboration-cursor` (설치만, 사용은 Step 3)

### 3.2 환경변수 파일
- `frontend/.env.example` 신규: `VITE_WS_URL=ws://localhost:1234`
- `frontend/.env` 신규 (.gitignore에 이미 제외되는지 확인 필요): 동일 값

### 3.3 [DocumentEditor.tsx](frontend/src/app/components/DocumentEditor.tsx) 수정
- import 추가: `* as Y from 'yjs'`, `WebsocketProvider` from `y-websocket`, `Collaboration` from `@tiptap/extension-collaboration`.
- 컴포넌트 내부 `useMemo` 또는 `useRef`로 **documentId에 따라** Y.Doc과 WebsocketProvider 생성:
  - `const ydoc = useMemo(() => new Y.Doc(), [documentId])`
  - `const provider = useMemo(() => new WebsocketProvider(import.meta.env.VITE_WS_URL, documentId, ydoc), [documentId, ydoc])`
- `useEditor`의 `extensions` 수정:
  - `StarterKit.configure({ history: false })`
  - `Collaboration.configure({ document: ydoc })`
- `useEditor`의 `content` prop **제거** (하드코딩 `initialHTML` 제거). Yjs가 document state 제공.
- `onUpdate`의 `console.debug` **제거** (synchronization은 provider가 담당).
- `useEffect` 클린업 확장: 언마운트 시 `provider.destroy()`, `ydoc.destroy()` 추가.
- `initialHTML` 변수 **삭제**.

### 3.4 손대지 않는 영역 (Step 3에서 처리)
- `collaborators` mock state, `CollaboratorCursor` 컴포넌트, 좌표 오프셋 계산 — 그대로 둠. Step 2 테스트에는 영향 없음(시각적으로는 부정확한 커서가 계속 보이지만 동기화 기능과는 분리됨).

---

## 4. 작업 순서 (의존 관계 기준)

1. 백엔드 `server.ts`에 WS 서버 결합. `npm run dev` 로그에 `Server listening on :1234` 외에 에러 없는지만 확인.
2. 프론트 의존성 설치 (`npm install` in `frontend/`).
3. `frontend/.env.example` + `.env` 생성.
4. `DocumentEditor.tsx` 리팩토링 (Y.Doc, provider, extensions, cleanup).
5. 백엔드·프론트 동시 기동해 스모크 테스트.

각 단계 사이에 최소한의 확인(타입 에러/빌드 에러 없음) 후 다음으로 이동.

---

## 5. 테스트 기준 (이 단계 완료 조건)

1. **백엔드 기동**: `npm run dev` (backend) → 에러 없이 시작, `/health` 여전히 200.
2. **WS 연결**: 브라우저 DevTools Network 탭에서 `ws://localhost:1234/<documentId>` 연결이 `101 Switching Protocols`로 성공.
3. **동시 편집 동기화**: 동일 documentId로 두 탭을 열고 한쪽에서 입력 → 다른쪽에 1초 내로 반영.
4. **동시 충돌 자동 병합**: 두 탭에서 서로 다른 위치를 동시에 입력 → 양쪽 모두 두 입력이 모두 포함된 동일한 결과로 수렴 (CRDT 병합 확인).
5. **새로고침 시 유지**: 두 탭 중 하나만 새로고침해도 편집 내용 유지 (다른 탭의 Y.Doc이 sync 단계에서 전달). 단, **두 탭 모두 끈 뒤 재접속 시 데이터는 사라짐** (영구 저장은 Step 4).

---

## 6. 이 단계에서 하지 않을 것 (의도적 제외)

- **협업 커서 표시** — Step 3 (`CollaborationCursor` + Awareness user 필드).
- **MongoDB 영속화** — Step 4. 이번 단계 Y.Doc은 모두 in-memory.
- **Redis 캐시** — Step 7.
- **스냅샷/버전 관리** — Step 5~6.
- **문서 목록 API / Dashboard Mongo 연동** — Step 4에 포함.
- **WS 인증 / room 권한** — 제안서에 없음.
- **로그인 시 사용자 이름·색상 생성** — Step 3 (커서 단계에서 필요).

---

위 결정 사항(특히 **포트 1234 공유**, **URL pathname = documentId**, **initialHTML 제거**)을 확인해 주시면 Step 2 구현을 시작하겠습니다.
