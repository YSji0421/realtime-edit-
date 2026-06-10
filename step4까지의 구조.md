# DocFlow 프로젝트 구조 및 구현 기능 정리 (2026-05-06)

## 1. 프로젝트 개요

- **프로젝트명**: DocFlow — 실시간 협업 문서 편집기
- **저장소 경로**: `c:\Users\youns\바탕 화면\realtime\realtime-edit-\`
- **구성**: 백엔드(Node.js/Express + WebSocket) + 프론트엔드(React + Tiptap) + MongoDB

---

## 2. 기술 스택

| 계층 | 기술 |
|------|------|
| 프론트엔드 | React 18, TypeScript, Vite 6, react-router 7 |
| 에디터 | Tiptap 3.22 (ProseMirror 기반), StarterKit |
| 실시간 협업 | Yjs 13, y-websocket, @tiptap/extension-collaboration, @tiptap/extension-collaboration-caret |
| UI/스타일 | Tailwind CSS 4, Radix UI, lucide-react |
| 백엔드 | Node.js 20, Express 4, ws 8, y-websocket/bin/utils |
| 데이터베이스 | MongoDB 7 (도커 또는 로컬) |
| 개발 도구 | tsx (watch 모드), patch-package, dotenv, CORS |

---

## 3. 디렉토리 구조

```
realtime-edit-/
├── IMPLEMENTATION_PLAN.md       # 전체 8단계 마스터 플랜
├── PROGRESS_REPORT.md           # 진행 보고서
├── STEP1_PLAN.md / STEP2_PLAN.md / STEP4_PLAN.md
├── backend/
│   ├── package.json
│   ├── tsconfig.json
│   └── src/
│       ├── server.ts            # HTTP + WebSocket 서버 진입점
│       ├── config/env.ts        # 환경변수 로더
│       ├── db/mongo.ts          # MongoDB 연결·컬렉션 관리
│       ├── routes/documents.ts  # REST API 라우터
│       └── yjs/persistence.ts   # Y.Doc 영속화 로직
└── frontend/
    ├── package.json
    ├── vite.config.ts
    ├── patches/                 # patch-package (한글 IME 패치)
    └── src/
        ├── main.tsx             # React 진입점 (BrowserRouter)
        └── app/
            ├── App.tsx          # 라우팅 + 세션 관리
            ├── components/
            │   ├── LoginCard.tsx        # 로그인 폼
            │   ├── Dashboard.tsx        # 문서 목록
            │   ├── DocumentList.tsx
            │   ├── DocumentEditor.tsx   # 실시간 협업 에디터
            │   ├── Header.tsx
            │   └── ui/                  # Radix 기반 공통 UI
            └── lib/api.ts               # REST API 클라이언트
```

---

## 4. 백엔드 구조

### 4.1 [server.ts](realtime-edit-/backend/src/server.ts)
- Express HTTP 서버 + CORS 설정
- 동일 포트(기본 `1234`)에서 WebSocket 업그레이드 처리
- `y-websocket`의 `setupWSConnection` 사용 → URL 경로(`/:documentId`)를 room 식별자로 활용
- `/health` 헬스체크 엔드포인트 노출

### 4.2 [routes/documents.ts](realtime-edit-/backend/src/routes/documents.ts) — REST API
| 메서드 | 경로 | 설명 |
|--------|------|------|
| `GET` | `/api/documents` | 문서 목록 (updatedAt 최신순) |
| `POST` | `/api/documents` | 새 문서 생성 |
| `GET` | `/api/documents/:id` | 단일 문서 메타데이터 조회 |
| `PATCH` | `/api/documents/:id` | 제목 수정 |

- `latestState`(바이너리) 필드는 응답에서 제외하여 페이로드 최적화
- MongoDB ObjectId는 16진수 문자열로 직렬화

### 4.3 [yjs/persistence.ts](realtime-edit-/backend/src/yjs/persistence.ts) — Yjs 영속화
- `bindState(docName, ydoc)`: 클라이언트 접속 시 MongoDB에서 `latestState` 로드 후 Y.Doc에 적용
- `writeState(docName, ydoc)`: 모든 클라이언트가 떠난 시점에 최종 상태를 MongoDB에 저장
- 업데이트 이벤트는 **2초 debounce**로 묶어서 기록 (쓰기 폭주 방지)
- 단일 yjs 인스턴스 보장을 위해 `createRequire`로 yjs 로드 (중복 import 경고 회피)
- MongoDB Binary 타입 → `.buffer`로 Uint8Array 복원

### 4.4 [db/mongo.ts](realtime-edit-/backend/src/db/mongo.ts)
- MongoDB 클라이언트 풀 싱글톤
- `documents` 컬렉션에 `updatedAt` 인덱스 자동 생성

### 4.5 [config/env.ts](realtime-edit-/backend/src/config/env.ts)
- 환경변수: `PORT`(기본 1234), `MONGO_URI`, `MONGO_DB`(기본 `docflow`), `CORS_ORIGIN`

### 4.6 데이터 모델 (MongoDB `documents` 컬렉션)
```json
{
  "_id": ObjectId,
  "title": "Document Title",
  "createdAt": "ISO 시각",
  "updatedAt": "ISO 시각",
  "latestState": <Binary>   // Y.encodeStateAsUpdate(ydoc) 결과
}
```

---

## 5. 프론트엔드 구조

### 5.1 라우팅 ([App.tsx](realtime-edit-/frontend/src/app/App.tsx))
| 경로 | 컴포넌트 | 설명 |
|------|----------|------|
| `/` | LoginCard / Dashboard | 미로그인 시 로그인 폼, 로그인 시 문서 목록 |
| `/documents/:id` | DocumentEditor | 실시간 편집기 |
| `*` | `<Navigate to="/" />` | 잘못된 경로 |

- 세션은 `sessionStorage`에 `{ name, color }` 형태로 저장
- 이메일을 입력하면 `@` 앞부분을 사용자명으로, 8색 팔레트에서 무작위 색상을 부여

### 5.2 [DocumentEditor.tsx](realtime-edit-/frontend/src/app/components/DocumentEditor.tsx) — 핵심 협업 에디터
- `Y.Doc` 인스턴스 생성 + `WebsocketProvider`로 `ws://localhost:1234/:documentId` 연결
- Tiptap 설정:
  - `StarterKit` (단, `history: false` — Yjs UndoManager가 대체)
  - `Collaboration` 확장: Y.Doc의 XmlFragment를 ProseMirror에 바인딩
  - `CollaborationCaret` 확장: Awareness로 다른 사용자의 이름·색상 커서 표시
- 도구 모음: Bold / Italic / List / Code 토글 버튼
- 제목 편집: 입력 후 **500ms debounce → `PATCH /api/documents/:id`**로 동기화
- 컴포넌트 언마운트 시 provider, ydoc, editor 모두 `destroy()` 호출

### 5.3 [Dashboard.tsx](realtime-edit-/frontend/src/app/components/Dashboard.tsx)
- 마운트 시 `GET /api/documents`로 목록 조회
- "Create New Document" 버튼 → `POST /api/documents` 후 새 문서로 라우팅
- 항목 클릭 시 `/documents/:id`로 이동

### 5.4 [lib/api.ts](realtime-edit-/frontend/src/app/lib/api.ts)
- `listDocuments`, `createDocument`, `getDocument`, `updateDocument`
- 베이스 URL은 `VITE_API_URL` 환경변수로 주입

### 5.5 [LoginCard.tsx](realtime-edit-/frontend/src/app/components/LoginCard.tsx)
- 이메일 / 비밀번호 입력 폼 (실 인증은 미구현)
- 이메일만 사용해 사용자 식별자 생성

---

## 6. 구현된 핵심 기능

### 6.1 완료 ✅
| 분류 | 기능 | 관련 파일 |
|------|------|-----------|
| 협업 | **실시간 동기화** (WebSocket 자동 브로드캐스트) | server.ts, DocumentEditor.tsx |
| 협업 | **CRDT 기반 충돌 해결** (Yjs 자동 병합) | persistence.ts, DocumentEditor.tsx |
| 협업 | **다중 사용자 커서 표시** (이름 + 색상) | DocumentEditor.tsx (CollaborationCaret) |
| 영속화 | **문서 자동 저장** (2초 debounce + 종료 시 flush) | persistence.ts |
| 영속화 | **재접속 시 상태 복원** (MongoDB → Y.Doc) | persistence.ts (bindState) |
| 문서 관리 | 문서 목록 / 생성 / 조회 / 제목 수정 (CRUD API) | documents.ts |
| 문서 관리 | 제목 인라인 편집 (500ms debounce) | DocumentEditor.tsx |
| 사용자 | 이메일 기반 간이 로그인 + sessionStorage 세션 | App.tsx, LoginCard.tsx |
| 사용자 | 사용자별 무작위 색상 부여 | App.tsx |
| 라우팅 | 새로고침 시에도 세션 유지 + 라우팅 복원 | App.tsx, react-router 7 |

### 6.2 예정 (Step 5~8) ⏳
- **스냅샷 저장 / 복원** (Step 5–6): 특정 시점의 Y.Doc 스냅샷 보관 후 복원
- **Redis 캐시** (Step 7): `doc:<id>:state` 캐시로 MongoDB 부하 감소
- **통합 테스트** (Step 8)

### 6.3 명시적으로 범위에서 제외된 항목
- 정식 사용자 인증 (비밀번호 검증, 회원가입)
- 권한 관리 / 공유 / 초대
- 댓글, 다이어그램 등 부가 기능

---

## 7. 알려진 이슈 및 해결 현황

| # | 이슈 | 상태 | 해결 방법 |
|---|------|------|-----------|
| 1 | 한글 입력 시 빈 문서 첫 글자 조합 중 커밋 발생 | ✅ 해결 | `patch-package`로 `@tiptap/y-tiptap` IME 가드 적용 |
| 2 | `y-websocket/bin/utils` ESM 로딩 실패 | ✅ 해결 | `createRequire`로 CJS 모듈 로드 |
| 3 | "Yjs was already imported" 중복 인스턴스 경고 | ✅ 해결 | persistence.ts에서도 `createRequire`로 yjs 로드 |
| 4 | MongoDB Binary 타입에서 Uint8Array 복원 실패 | ✅ 해결 | `.buffer` 속성으로 변환 |
| 5 | 페이지 새로고침 시 로그인 화면으로 이동 | ✅ 해결 | sessionStorage 기반 세션 + react-router v7 |
| 6 | 한글 탭 전환 시 조합 중인 글자 손실 | ⚠️ 미해결 | ProseMirror 수준 근본 수정 필요 — 사용자 가이드로 안내 |

---

## 8. 아키텍처 다이어그램

```
┌──────────────────────────── Browser ────────────────────────────┐
│                                                                  │
│  Login (email) → sessionStorage { name, color }                  │
│       │                                                           │
│       ▼                                                           │
│  Dashboard ──[REST GET /api/documents]──┐                        │
│       │                                  │                        │
│       ▼                                  │                        │
│  DocumentEditor                          │                        │
│  ├─ Tiptap (StarterKit, history:false)  │                        │
│  ├─ Collaboration (Y.Doc 바인딩)        │                        │
│  ├─ CollaborationCaret (Awareness)       │                        │
│  └─ WebsocketProvider ──[ws://1234/:id]─┼──┐                    │
└──────────────────────────────────────────┼──┼────────────────────┘
                                           │  │
                       ┌───────────────────┘  │
                       │ (REST) HTTP          │ (WS) Yjs sync
                       ▼                       ▼
              ┌─────────────────────────────────────────┐
              │  Express + ws (port 1234)               │
              │  ├─ /api/documents  → CRUD 라우터        │
              │  └─ WS upgrade → setupWSConnection      │
              │       └─ room per documentId            │
              │            └─ Y.Doc (메모리)            │
              └────────────────┬────────────────────────┘
                               │ bindState / writeState
                               ▼
              ┌─────────────────────────────────────────┐
              │  MongoDB ─ documents 컬렉션              │
              │   { _id, title, createdAt, updatedAt,   │
              │     latestState: Binary }                │
              └─────────────────────────────────────────┘
                               │
                               ▼ (Step 7 예정)
              ┌─────────────────────────────────────────┐
              │  Redis: doc:<id>:state (캐시)            │
              └─────────────────────────────────────────┘
```

---

## 9. 실행 방법

### 9.1 MongoDB
```bash
docker run -d -p 27017:27017 --name mongo mongo:7
# 또는 로컬 mongod 실행
```

### 9.2 백엔드
```bash
cd backend
npm install
npm run dev          # tsx watch — http://localhost:1234
```

### 9.3 프론트엔드
```bash
cd frontend
npm install          # postinstall 에서 patch-package 자동 적용
npm run dev          # Vite — http://localhost:5173
```

### 9.4 환경변수 예시
**backend/.env**
```
PORT=1234
MONGO_URI=mongodb://localhost:27017
MONGO_DB=docflow
CORS_ORIGIN=http://localhost:5173
```

**frontend/.env**
```
VITE_API_URL=http://localhost:1234
VITE_WS_URL=ws://localhost:1234
```

---

## 10. 진행 단계 요약

| 단계 | 내용 | 상태 |
|------|------|------|
| Step 1 | 백엔드 스캐폴딩 (Express + WS 기초) | ✅ 완료 |
| Step 2 | y-websocket + Tiptap Collaboration 통합 | ✅ 완료 |
| Step 3 | 사용자 커서/Awareness | ✅ 완료 |
| Step 4 | MongoDB 영속화 + REST CRUD | ✅ 완료 |
| Step 5 | 스냅샷 저장 | ⏳ 예정 |
| Step 6 | 스냅샷 복원 | ⏳ 예정 |
| Step 7 | Redis 캐시 도입 | ⏳ 예정 |
| Step 8 | 통합 테스트 | ⏳ 예정 |

---

## 11. 결론

DocFlow는 제안서의 핵심 4대 요구사항(실시간 동기화 / CRDT 충돌 해결 / 커서 시각화 / 문서 영구 저장)을 **Step 4까지 모두 완료한 상태**다. 핵심 협업 로직은 Yjs + y-websocket + Tiptap Collaboration 조합으로 간결하게 구현되었으며, 백엔드 영속화는 MongoDB Binary 필드에 Y.Doc 상태를 저장하는 단순한 모델을 채택했다. 남은 작업은 스냅샷 기능, Redis 캐시, 통합 테스트이며 Step 5~8 단계로 계획되어 있다.
