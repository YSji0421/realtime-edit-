# DocFlow 개발 진행 보고서

작성일: 2026-04-22

---

## 1. 프로젝트 개요

### 1.1 프로젝트명
**DocFlow** — 실시간 협업 문서 편집기

### 1.2 목표
여러 사용자가 하나의 문서를 동시에 편집할 때 충돌 없이 자동 병합되고, 다른 사용자의 편집 위치가 실시간으로 보이며, 편집 이력이 영구 저장·복원되는 웹 기반 협업 에디터.

### 1.3 제안서 요구사항
| # | 요구사항 | 요약 |
|---|---|---|
| 1 | 실시간 동기화 | WebSocket으로 입력을 서버 전송, 모든 클라이언트에 즉시 브로드캐스트 |
| 2 | 충돌 해결(CRDT) | Yjs 라이브러리로 자동 병합 |
| 3 | 커서 추적 시각화 | 다른 사용자 편집 위치를 이름·색상 레이블과 함께 표시 |
| 4 | 문서 버전 관리(스냅샷) | 편집 이력 저장 + 특정 시점으로 되돌리기. 저장소 MongoDB |
| 5 | 기술 스택 | React·Tiptap / Node.js·y-websocket / Redis·MongoDB |

### 1.4 기술 스택 (확정)
- **프론트엔드**: React 18, TypeScript, Vite 6, Tiptap 3.22
- **CRDT**: Yjs 13, y-websocket 2, @tiptap/extension-collaboration, @tiptap/extension-collaboration-caret
- **라우팅·세션**: react-router 7, sessionStorage
- **백엔드**: Node.js 20, Express 4, ws 8, y-websocket(`bin/utils`)
- **DB**: MongoDB 7 (Docker), Redis (예정, Step 7)
- **툴**: tsx(watch), patch-package, cors, dotenv

---

## 2. 시스템 아키텍처

### 2.1 시스템 구성도

아래는 현재 구현된 요소(실선)와 잔여 작업(점선)을 구분한 전체 구성입니다.

```
 ┌───────────────────────── Browser (client) ─────────────────────────┐
 │                                                                    │
 │  ┌────────────┐  ┌────────────────────────────────────┐            │
 │  │ LoginCard  │  │ React App  (Vite dev :5173)        │            │
 │  │ sessionStg │  │  ┌──────────────────────────────┐  │            │
 │  └────────────┘  │  │ Dashboard  — REST fetch      │  │            │
 │                  │  └──────────────────────────────┘  │            │
 │                  │  ┌──────────────────────────────┐  │            │
 │                  │  │ DocumentEditor               │  │            │
 │                  │  │  ├─ Tiptap + StarterKit      │  │            │
 │                  │  │  ├─ Collaboration  ─► Y.Doc  │  │            │
 │                  │  │  ├─ CollaborationCaret       │  │            │
 │                  │  │  │   (Awareness: name,color) │  │            │
 │                  │  │  └─ WebsocketProvider ──────┐│  │            │
 │                  │  └──────────────────────────────┘  │            │
 │                  └────────────────────┬───────────────┘            │
 │                                       │                            │
 └───────────────────────────────────────┼────────────────────────────┘
                                         │ ws:// (Yjs sync + awareness)
                                         │ http:// (REST /api/documents)
 ┌───────────────────────────────────────┼────────────────────────────┐
 │  Node.js Backend  (Express :1234)     │                            │
 │                                       │                            │
 │  ┌───────────────────────┐  ┌─────────▼──────────────┐             │
 │  │ REST Routes           │  │ WebSocket upgrade      │             │
 │  │  /api/documents       │  │  └─ setupWSConnection  │             │
 │  │   GET / POST / PATCH  │  │     (room = docId)     │             │
 │  └───────────┬───────────┘  └───────────┬────────────┘             │
 │              │                          │                          │
 │              │                          ▼                          │
 │              │                 ┌─────────────────┐                 │
 │              │                 │ Yjs in-memory   │                 │
 │              │                 │ Y.Doc per room  │                 │
 │              │                 └────────┬────────┘                 │
 │              │                          │ update events (debounce 2s)
 │              │                          │                          │
 │              │                 ┌────────▼────────────┐             │
 │              │                 │ persistence         │             │
 │              │                 │  bindState /        │             │
 │              │                 │  writeState         │             │
 │              │                 └────────┬────────────┘             │
 │              │                          │                          │
 │              │      ┌───────────────────┼─────────┐                │
 │              │      │                   │         │                │
 │              ▼      ▼                   ▼         ▼                │
 │        ┌──────────────────┐    ┌──────────────┐                    │
 │        │   MongoDB        │    │   Redis      │  (Step 7: 예정)     │
 │        │   docker :27017  │    │   :6379      │  실시간 캐시         │
 │        │   db=docflow     │    │   (점선)      │                    │
 │        │  ┌────────────┐  │    └──────────────┘                    │
 │        │  │ documents  │  │                                        │
 │        │  └────────────┘  │                                        │
 │        │  ┌────────────┐  │                                        │
 │        │  │ snapshots  │  │ (Step 5: 예정)                          │
 │        │  │ (점선)      │  │                                        │
 │        │  └────────────┘  │                                        │
 │        └──────────────────┘                                        │
 └────────────────────────────────────────────────────────────────────┘
```

### 2.2 통신 흐름 요약

| 흐름 | 프로토콜 | 역할 |
|---|---|---|
| 사용자 입력 → 다른 사용자 화면 | WebSocket (Yjs sync protocol) | 1초 이내 반영, CRDT 자동 병합 |
| 커서/선택 위치 → 다른 사용자 화면 | WebSocket (Yjs awareness) | name, color 함께 전파 |
| 문서 목록·메타·타이틀 | HTTP REST (CORS 5173↔1234) | 대시보드·타이틀 편집 |
| Y.Doc state 저장 | 서버 내부 (debounce 2s) | MongoDB `documents.latestState` |
| 문서 재접속 복원 | 서버 내부 (bindState) | MongoDB → Y.Doc → WS sync |
| **(예정) 스냅샷 저장** | HTTP REST | `POST /api/documents/:id/snapshots` |
| **(예정) 스냅샷 복원** | HTTP REST + WS room 교체 | 서버가 Y.Doc 참조 교체 후 클라이언트 재동기화 |
| **(예정) Redis 캐시 경유** | 서버 내부 | Redis 우선 read/write, miss 시 MongoDB |

### 2.3 ERD

현재 구현된 컬렉션은 실선, 예정 컬렉션은 점선(`Step 5`) 표시.

```
┌───────────────────────────────┐
│  documents                    │  (구현 완료)
├───────────────────────────────┤
│ _id          ObjectId  PK     │
│ title        string           │
│ createdAt    Date             │
│ updatedAt    Date             │
│ latestState  Binary           │  Y.encodeStateAsUpdate(ydoc)
└──────────────┬────────────────┘
               │
               │ 1 : N  (documentId 참조)
               │
               ▼
┌ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─┐
│  snapshots                    │  (Step 5 예정)
├ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─┤
│ _id          ObjectId  PK     │
│ documentId   string  FK       │  documents._id 의 hex 문자열
│ label        string  nullable │
│ triggeredBy  "manual"|"auto"  │
│ createdAt    Date             │
│ state        Binary           │  Y.encodeStateAsUpdate 결과
└ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─┘

┌ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─┐
│  Redis keys                   │  (Step 7 예정)
├ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─┤
│ doc:<documentId>:state        │  Binary, TTL 기반
└ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─┘
```

참고: 사용자 인증은 제안서 범위 밖이므로 `users` 컬렉션이 없고, 세션은 클라이언트 `sessionStorage`에만 저장됩니다(`docflow.user` 키: `{name, color}`).

---

## 3. 핵심 기능 구현 현황

### 3.1 완료 상태 매트릭스

| 요구사항 | 구현 단계 | 상태 |
|---|---|---|
| 실시간 동기화 (WebSocket 브로드캐스트) | Step 2 | ✅ 완료 |
| CRDT 충돌 해결 (Yjs) | Step 2 | ✅ 완료 |
| 커서 추적 시각화 (이름·색상) | Step 3 | ✅ 완료 |
| 문서 목록·메타·영구 저장 (MongoDB) | Step 4 | ✅ 완료 |
| 스냅샷 저장 (수동·자동·목록·삭제) | Step 5 | ✅ 완료 |
| 스냅샷 복원 | Step 6 | ⏳ 예정 |
| Redis 캐시 최적화 | Step 7 | ⏳ 예정 |
| 통합 스모크 테스트 | Step 8 | ⏳ 예정 |

### 3.2 기능별 개발 화면 (UI)

#### 로그인 → 대시보드 → 에디터 플로우
- **LoginCard**: 이메일 입력 → `email.split('@')[0]`을 사용자명으로 사용, 팔레트에서 랜덤 색상 부여
- **Dashboard**: MongoDB 문서 목록을 최신순 표시, "Create New Document" 버튼 → `POST /api/documents` → 새 문서 ObjectId로 라우팅 (`/documents/:id`)
- **DocumentEditor**: Tiptap + 툴바(Bold, Italic, List, Code) + 제목 입력 + 뒤로가기

#### 실시간 편집 시연
- 두 브라우저 창에서 같은 문서 열고 동시에 타이핑
- 입력 즉시 양쪽에 반영됨 (1초 미만)
- 동시 같은 위치 편집 시 자동 병합 (Yjs CRDT)

#### 커서 시각화 시연
- 다른 사용자의 커서 위치가 색상 막대 + 이름 라벨로 표시 (`.collaboration-carets__caret` / `__label` 클래스)
- 선택 영역도 반투명 배경색으로 표시

#### 영구 저장 시연
- 모든 탭 닫음 → 재접속 → 이전 편집 내용 그대로 복원 (MongoDB `documents.latestState` 경유)
- 타이틀 편집 시 500ms debounce 후 `PATCH /api/documents/:id` 호출

### 3.3 REST API 호출 결과

개발 중 수동 검증한 실제 응답 (production-like):

#### POST /api/documents
```
$ curl -X POST http://localhost:1234/api/documents \
    -H "content-type: application/json" -d '{"title":"Test Doc"}'
HTTP/1.1 201
{
  "id": "69e822f1f81b665d05f9b809",
  "title": "Test Doc",
  "createdAt": "2026-04-22T01:22:57.816Z",
  "updatedAt": "2026-04-22T01:22:57.816Z"
}
```

#### GET /api/documents
```
HTTP/1.1 200
[
  {
    "id": "69e8238f53562625bdbb7944",
    "title": "Persist Test 2",
    "createdAt": "2026-04-22T01:25:35.746Z",
    "updatedAt": "2026-04-22T01:25:41.606Z"
  },
  {
    "id": "69e822f1f81b665d05f9b809",
    "title": "Renamed",
    "createdAt": "2026-04-22T01:22:57.816Z",
    "updatedAt": "2026-04-22T01:24:49.987Z"
  }
]
```

#### PATCH /api/documents/:id
```
$ curl -X PATCH http://localhost:1234/api/documents/69e822f1f81b665d05f9b809 \
    -H "content-type: application/json" -d '{"title":"Renamed"}'
HTTP/1.1 200
{
  "id": "69e822f1f81b665d05f9b809",
  "title": "Renamed",
  ...
  "updatedAt": "2026-04-22T01:23:05.684Z"
}
```

#### PATCH invalid ObjectId
```
$ curl -X PATCH http://localhost:1234/api/documents/xxx ...
HTTP/1.1 400
{"error":"invalid id"}
```

### 3.4 Yjs sync / Persistence 자동 검증 로그

노드 스크립트로 실제 WS + Mongo 경유 end-to-end 시나리오 검증:

```
# 두 가상 클라이언트가 동일 room에 접속, 각자 insert → 자동 병합
p1 sees: [{"name":"Alice","color":"#3B82F6"},{"name":"Bob","color":"#10B981"}]
p2 sees: [{"name":"Bob","color":"#10B981"},{"name":"Alice","color":"#3B82F6"}]

# Persistence: 입력 → 2초 대기 → disconnect → reconnect → 복원
created: 69e8238f53562625bdbb7944
restored: "ABCDEF"
```

---

## 4. 개발 중 발생된 이슈

### 4.1 환경/툴 이슈

| # | 이슈 | 원인 | 해결 |
|---|---|---|---|
| 1 | `npm install` 시 esbuild postinstall에서 `node` 명령 미발견 | 윈도우 nvm4w에서 cmd 서브쉘에 nodejs 경로가 PATH에 없음 | bash에서 `export PATH="/c/nvm4w/nodejs:$PATH"` 선행 실행 |
| 2 | `tsx watch`가 파일 변경을 감지 못함 | 한글+공백 포함 경로 (`새 폴더 (2)`)에서 chokidar 이벤트 감지 실패 | `dev` 스크립트를 `node --watch --import tsx`로 교체 (Node 내장 watch 사용) |
| 3 | 이전 실행된 좀비 node 프로세스가 포트 1234 점유 | watch 종료 시 자식 프로세스 잔존 | `taskkill //F //IM node.exe`로 일괄 정리 후 재기동 |

### 4.2 Node/패키지 호환 이슈

| # | 이슈 | 원인 | 해결 |
|---|---|---|---|
| 4 | `y-websocket/bin/utils` ESM import 실패 | 해당 파일이 CJS 전용 | `createRequire(import.meta.url)`로 로드 |
| 5 | `Yjs was already imported` 경고 | 백엔드에서 ESM `import * as Y from "yjs"`와 y-websocket이 `require("yjs")`를 각각 로드 → 서로 다른 모듈 인스턴스 | `persistence.ts`도 `createRequire`로 yjs 로드해 단일 인스턴스 공유 |
| 6 | MongoDB에서 읽은 `latestState`로 `Y.applyUpdate` 시 복원 실패 | 드라이버가 `Binary` 타입으로 반환하는데 `Buffer` 캐스팅 후 잘못 변환 | `raw.buffer` 접근으로 Uint8Array 획득 |
| 7 | `@tiptap/extension-collaboration-cursor` 설치 시 peer dep 충돌 | Tiptap v3에서 해당 패키지가 `@tiptap/extension-collaboration-caret`로 이름 변경 | v3 대응 패키지명으로 버전 명시(`@^3.22.4`) 재설치 |

### 4.3 UX·기능 이슈

| # | 이슈 | 원인 | 해결 |
|---|---|---|---|
| 8 | 문서 페이지에서 새로고침하면 로그인 화면으로 이동 | App 상태가 메모리 state만, URL은 `/` 고정 | `sessionStorage`에 user 저장 + `react-router` v7 도입해 `/documents/:id` 라우팅 |
| 9 | 한글 입력 시 빈 문서 첫 자리에서 `외` → 화면에 `오외` 표시 | `@tiptap/y-tiptap`의 `_typeChanged`가 IME `view.composing` 상태를 무시하고 DOM 재작성 → 조합 중인 IME 상태가 깨져 중간 음절이 커밋됨 | 해당 파일에 `view.composing` 가드 + `compositionend` 시 `_forceRerender` 패치. `patch-package`로 영속화(`patches/@tiptap+y-tiptap+3.0.3.patch`, `postinstall` 훅) |
| 10 | (알려진 잔여) 한글 조합 중 탭 스위치 시 조합 중이던 글자 사라짐 | 브라우저가 blur 시 composition을 commit하지 않는 경우 존재 | 현재는 사용자 주의 가이드로 대응. 근본 해결은 Step 5 이후 재검토 |

---

## 5. 잔여 개발 일정 및 계획

### 5.1 남은 Step 요약

| Step | 제목 | 요구사항 대응 | 주요 산출물 |
|---|---|---|---|
| **Step 5** | 스냅샷 저장 | 제안서 4 | `snapshots` 컬렉션, `POST/GET /api/documents/:id/snapshots`, 주기적 자동 스냅샷 |
| **Step 6** | 스냅샷 복원 | 제안서 4 | `POST /api/documents/:id/snapshots/:snapshotId/restore`. 서버에서 **새 Y.Doc 생성 → room 참조 교체 → 전 클라이언트 재동기화** (단순 `applyUpdate`로는 CRDT 특성상 진짜 되돌리기 불가) |
| **Step 7** | Redis 캐시 레이어 | 제안서 5 | `ioredis` 추가, `bindState`에서 Redis 우선 로드 → miss 시 MongoDB fallback |
| **Step 8** | 통합 스모크 테스트 | 전체 | 2~3 브라우저 end-to-end 시나리오 1회 실행, 산출물 체크리스트 점검 |

### 5.2 단계별 예상 범위

- **Step 5**: 백엔드 라우터·컬렉션 추가, 프론트 버전 히스토리 드로어 UI (목록 표시·수동 저장 버튼)
- **Step 6**: 서버 측 room 교체 로직(활성 WS 연결 식별 → Y.Doc 재생성 → sync step 강제). 프론트 provider destroy/recreate 로직
- **Step 7**: bindState/writeState에 Redis 우선 경로 추가. 장애 시 MongoDB 폴백 확인. 실패 시 서비스 중단되지 않게 방어
- **Step 8**: 동시 편집 / 커서 / 스냅샷 생성 / 복원 / 재접속 복원 end-to-end 한 번씩 수동 확인

### 5.3 범위 밖 항목 (명시적 제외)

다음은 제안서 요구사항에 없으므로 계획에 포함하지 않음:
- 사용자 인증 (실제 로그인/회원가입)
- 문서 소유자·권한 관리
- 문서 삭제 API
- 타이틀 실시간(Yjs) 동기화
- 댓글·알림·다이어그램 등 기능
- Atlas/Docker 배포 자동화

### 5.4 추후 논의 필요 항목

- **한글 IME 탭 전환 시 조합 손실(이슈 #10)**: 근본 해결은 ProseMirror commit-on-blur 타이밍 제어가 필요하며, Step 5 이후 재평가 예정
- **발표 직전 UX 보강**: 에러 토스트, 문서 없을 때의 빈 상태 안내, 로딩 스피너 등

---

## 부록 A. 실행 가이드

### 백엔드
```
cd backend
npm install
npm run dev          # → :1234
```

### 프론트엔드
```
cd frontend
npm install          # patch-package가 postinstall로 Tiptap IME 패치 자동 적용
npm run dev          # → :5173
```

### MongoDB
```
docker run -d -p 27017:27017 --name mongo mongo:7
```

### 환경변수
- `backend/.env`: `PORT=1234`, `MONGO_URI=mongodb://localhost:27017`, `MONGO_DB=docflow`, `CORS_ORIGIN=http://localhost:5173`
- `frontend/.env`: `VITE_WS_URL=ws://localhost:1234`, `VITE_API_URL=http://localhost:1234`

---

## 부록 B. 관련 계획 문서

- [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md) — 전체 8단계 마스터 플랜
- [STEP1_PLAN.md](STEP1_PLAN.md) — 백엔드 스캐폴딩
- [STEP2_PLAN.md](STEP2_PLAN.md) — y-websocket + Yjs Collaboration 통합
- [STEP4_PLAN.md](STEP4_PLAN.md) — MongoDB 영구 저장 + 문서 목록 연동
