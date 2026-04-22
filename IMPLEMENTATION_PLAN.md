# 구현 계획서

## 1. 현재 상태 분석

### 현재 코드
- **프론트엔드만 존재** (백엔드 디렉토리 없음)
- [frontend/src/app/components/DocumentEditor.tsx](frontend/src/app/components/DocumentEditor.tsx): Tiptap `StarterKit` 단독 사용, 협업 기능 없음
  - `collaborators`가 [DocumentEditor.tsx:65-68](frontend/src/app/components/DocumentEditor.tsx#L65-L68)에 하드코딩된 mock
  - [`CollaboratorCursor`](frontend/src/app/components/DocumentEditor.tsx#L225-L253)는 character position을 픽셀로 근사 변환 (부정확)
  - [`onUpdate`](frontend/src/app/components/DocumentEditor.tsx#L81-L85)는 `console.debug`만 호출, 외부 전송 없음
  - `initialHTML`이 컴포넌트 내부에 하드코딩됨 — 서버 문서 로드 시점 없음
- [frontend/src/app/App.tsx](frontend/src/app/App.tsx): 로컬 상태만으로 로그인/뷰 전환, 사용자 이름·색상 정보 없음
- [frontend/package.json](frontend/package.json): Yjs/y-websocket/Collaboration 관련 의존성 없음

### 유지 / 변경 / 제거 판단
| 부분 | 판단 | 이유 |
|---|---|---|
| Tiptap `useEditor` + 툴바 UI | **유지** | 제안서 기술 스택 고정 |
| `StarterKit` 중 history 모듈 | **제거(비활성화)** | Yjs Collaboration과 충돌, Yjs UndoManager로 대체 필요 |
| 하드코딩된 `collaborators` state + mock 배열 | **제거** | Awareness 프로토콜로 대체 |
| 좌표 근사 기반 `CollaboratorCursor` 컴포넌트 | **제거** | `@tiptap/extension-collaboration-cursor`가 ProseMirror 내부에서 정확한 좌표로 직접 렌더링 |
| `initialHTML` 하드코딩 | **제거** | 문서 내용은 Y.Doc에서 로드 |
| `title` local state | **변경** | Y.Doc의 Y.Text 필드로 공유하거나 MongoDB 메타로 분리 |
| `onUpdate` console.debug | **제거** | y-websocket이 동기화 담당 |
| `App.tsx` 로그인 상태 | **변경** | 협업자 이름·색상을 생성/전달하도록 확장 (제안서 범위 내 최소 변경) |
| 백엔드 디렉토리 | **신규 생성** | 존재하지 않음 |

---

## 2. 제안서 요구사항별 구현 방식

### 요구사항 1: 실시간 동기화 (WebSocket 브로드캐스팅)
- 프론트: `y-websocket`의 `WebsocketProvider`로 서버와 연결. Tiptap 입력은 Y.Doc에 반영되고 provider가 자동 직렬화/전송.
- 백엔드: Node.js에서 `y-websocket/bin/utils`의 `setupWSConnection`을 호스팅. 동일 `room`(= documentId)에 연결된 모든 클라이언트에 Yjs 업데이트 브로드캐스트.

### 요구사항 2: 충돌 해결 (CRDT, Yjs)
- Tiptap `Collaboration` 확장을 에디터 extensions에 추가, `Y.Doc`의 `XmlFragment`를 바인딩. StarterKit의 `history`는 `false`로 비활성화.
- 두 사용자의 동시 편집은 Yjs의 CRDT 병합 규칙으로 자동 해결됨 (별도 코드 없음). 충돌 해결 로직은 Yjs에 위임.

### 요구사항 3: 커서 추적 시각화
- Tiptap `CollaborationCursor` 확장을 추가하고 `WebsocketProvider`의 Awareness에 `{ name, color }` 설정.
- 좌표는 ProseMirror 내부에서 정확히 계산되어 렌더링됨 — 현재의 좌표 근사 로직은 제거.
- App.tsx에서 사용자 이름 입력/생성 및 색상 랜덤 부여 (로그인 시점에 확정) 후 DocumentEditor로 전달.

### 요구사항 4: 문서 버전 관리 (스냅샷, MongoDB)
- 스냅샷 모델: MongoDB에 `snapshots` 컬렉션을 두고, `documentId`·`createdAt`·`label`·`state`(= `Y.encodeStateAsUpdate(ydoc)` 바이너리) 저장.
- 트리거: y-websocket 서버 측에서 문서 업데이트 debounce 후 주기적 스냅샷 + 사용자 명시 저장 API.
- 복원: **기존 Y.Doc에 `Y.applyUpdate`로 덮어쓰면 CRDT 특성상 과거·현재 state가 병합되어 "진짜 되돌리기"가 되지 않음.** 따라서 서버에서 스냅샷 state로 초기화된 **새 Y.Doc을 생성해 해당 room의 Y.Doc 참조를 교체**하고, 접속 중인 모든 클라이언트의 연결을 재동기화(sync step)시켜 복원된 상태만 보이도록 한다.
- UI: 에디터 헤더에 버전 히스토리 드로어(목록 조회 + 특정 시점 복원 버튼). 제안서에 없는 diff view·자동 병합 선택 UI 등은 추가하지 않음.

### 요구사항 5: 기술 스택
- 프론트: React + Tiptap (기존 유지) + `yjs`, `y-websocket`, `@tiptap/extension-collaboration`, `@tiptap/extension-collaboration-cursor` 신규.
- 백엔드: Node.js + `ws` + `y-websocket` (서버 유틸). Socket.io 사용하지 않음.
- DB:
  - **MongoDB**: `documents`(메타) + `snapshots`(버전 스냅샷) 영구 저장. 기본 저장소로 먼저 구현.
  - **Redis**: 활성 문서의 최신 Y.Doc state 실시간 캐시. 기능 완성 후 **최적화 단계**에서 추가 (room 조회 시 Redis 우선 → 미스 시 MongoDB fallback).

---

## 3. 단계별 구현 순서 (각 단계 독립 테스트 가능)

### Step 1. 백엔드 스캐폴딩
- `backend/` 디렉토리 생성 (`package.json`, `src/server.ts` 또는 `src/server.js`, `.env.example`).
- 의존성: `ws`, `y-websocket`, `yjs`, `mongodb`, `dotenv`. (Redis는 Step 6에서 추가)
- **테스트**: `npm run dev`로 서버 기동, health check 엔드포인트 200 응답.

### Step 2. y-websocket 서버 + 프론트 Yjs/Tiptap Collaboration 통합 (요구사항 1, 2)
- 백엔드: `setupWSConnection`으로 WebSocket 서버 구동, `ws://host:port/<documentId>` 형식으로 room 라우팅. 아직 DB 연동 없음 — in-memory 동작.
- 프론트:
  - `frontend/package.json`에 `yjs`, `y-websocket`, `@tiptap/extension-collaboration`, `@tiptap/extension-collaboration-cursor` 추가.
  - [DocumentEditor.tsx](frontend/src/app/components/DocumentEditor.tsx) 수정:
    - `Y.Doc`과 `WebsocketProvider` 생성 (`documentId` = room 이름).
    - `useEditor`의 `extensions`에 `StarterKit.configure({ history: false })`, `Collaboration.configure({ document: ydoc })` 추가.
    - 하드코딩된 `initialHTML` 제거 (서버/스냅샷이 빈 경우만 기본 텍스트 삽입하는 1회성 로직은 허용).
    - `onUpdate` 내 console.debug 제거.
- **테스트**: 실제 프론트 UI 두 탭에서 동일 `documentId` 열고 동시 타이핑 → 양쪽 반영, 동시 충돌 병합 확인.

### Step 3. 협업 커서 활성화 (요구사항 3)
- [App.tsx](frontend/src/app/App.tsx)에서 로그인 시 `user = { name, color }` 생성 (랜덤 색상 팔레트 1개), `DocumentEditor`에 prop 전달.
- `CollaborationCursor.configure({ provider, user })` 확장 추가.
- 기존 `CollaboratorCursor` 컴포넌트·`collaborators` state·좌표 오프셋 계산 로직 제거.
- **테스트**: 두 탭에서 서로의 caret·selection이 이름/색상 레이블과 함께 보이는지 확인.

### Step 4. MongoDB 영구 저장 + 문서 목록 연동 (요구사항 4, 5)
- 백엔드 MongoDB 연결 + `documents` 컬렉션(`_id`, `title`, `createdAt`, `updatedAt`).
- y-websocket `bindState` 훅에서:
  - **load**: 해당 documentId의 최신 스냅샷 state를 Mongo에서 조회 → 있으면 `Y.applyUpdate`로 Y.Doc 초기화, 없으면 빈 Y.Doc.
  - **persist**: 업데이트 debounce(예: 2초) 후 Mongo `documents` 컬렉션의 `latestState` 필드에 최신 state 저장.
- 문서 목록 API (`GET /api/documents`, `POST /api/documents`, `PATCH /api/documents/:id`) 구현 및 Dashboard·`title` 편집 UI를 Mongo 연동으로 교체.
- **테스트**: 모든 클라이언트 종료 후 재접속 시 직전 내용이 복원됨 + 새 문서 생성/타이틀 변경이 Dashboard와 다른 클라이언트에 반영됨.

### Step 5. 스냅샷 저장 (요구사항 4 저장 경로)
- 백엔드에 `snapshots` 컬렉션 + REST 엔드포인트:
  - `POST /api/documents/:id/snapshots` — 현재 Y.Doc state를 스냅샷으로 영속화 (label optional).
  - `GET /api/documents/:id/snapshots` — 목록 조회.
  - 주기적 자동 스냅샷 (예: N분 간격 또는 업데이트 누적 기준) 1종만 운영.
- **테스트**: API 호출 후 Mongo에 바이너리 state가 저장되는지, 목록 조회가 정렬된 순서로 반환되는지 확인.

### Step 6. 스냅샷 복원 — room 교체 방식 (요구사항 4 되돌리기)
- 엔드포인트: `POST /api/documents/:id/snapshots/:snapshotId/restore`.
- 서버 처리 순서 (핵심: `Y.applyUpdate`로 기존 Y.Doc에 덮어쓰지 않음):
  1. 해당 documentId의 현재 room에 연결된 모든 WS 클라이언트를 식별.
  2. 스냅샷 state로 초기화된 **새 Y.Doc**을 생성하고 y-websocket 내부 room 맵의 Y.Doc 참조를 교체.
  3. 해당 room의 모든 WS 연결에 sync step 메시지를 강제 발송(또는 서버가 연결을 끊어 클라이언트 재연결 유도) → 클라이언트는 새 Y.Doc의 state만을 기준으로 재동기화.
  4. `documents.latestState`도 복원된 state로 갱신.
- 프론트: 에디터 헤더에 "Version History" 버튼 → 드로어에서 타임스탬프/라벨 목록 + "Restore" 버튼. 재연결이 필요하면 provider를 destroy 후 재생성하는 로직 포함.
- **테스트**: 문서 편집 → 스냅샷 A 생성 → 추가 편집 → A 복원 시 모든 접속 클라이언트가 과거·현재 병합본이 아닌 **순수 A 시점 상태**만 보는지 확인.

### Step 7. Redis 캐시 레이어 (최적화)
- `ioredis` 의존성 추가, Redis 연결.
- `bindState` 훅 load 경로를 **Redis → Mongo → 빈 Y.Doc** 순으로 수정.
- persist 경로에 Redis 쓰기 추가 (Mongo는 기존대로 debounce write 유지). TTL은 room 유휴 시간 기준으로 설정.
- **테스트**: Redis 가동 상태에서 재접속 시 Mongo 쿼리 없이 Redis에서 로드되는지(로그로 경로 확인), Redis 중단 시 Mongo fallback으로 정상 동작하는지 확인.

### Step 8. 통합 스모크 테스트
- 2~3개 브라우저에서 동시 편집 / 커서 확인 / 스냅샷 생성 / 복원 / 재접속 복원의 end-to-end 시나리오 1회 실행.
- 제안서에 없는 기능(댓글, 권한, 알림, 다이어그램 등)은 이 계획에서 다루지 않음.
