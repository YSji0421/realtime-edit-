# Step 4 구현 세부 계획

**목표**: MongoDB에 문서 메타 + 최신 Y.Doc state를 영구 저장. Dashboard 문서 목록·타이틀 편집을 Mongo 연동으로 교체. 클라이언트가 모두 끊어진 뒤 재접속해도 내용이 유지되도록 한다.

관련 요구사항: 제안서 4(영구 저장 기반), 5(MongoDB).

---

## 1. 사전 결정 사항

| 항목 | 제안 | 대안 | 사유 |
|---|---|---|---|
| MongoDB 실행 환경 | **로컬 설치(MongoDB Community 7.x) 또는 Docker 단일 컨테이너** | Atlas 클라우드 | 오프라인 개발 가능, 응답 지연 최소. 사용자 환경에 맞게 택1 — 계획상 연결 문자열만 `.env`로 주입 |
| Mongo 드라이버 | **공식 `mongodb` 패키지** (Step 1에서 이미 설치) | Mongoose | 스키마가 단순, 바이너리 state 처리에 직접 드라이버가 편함 |
| 문서 ID 체계 | **Mongo `ObjectId.toHexString()`을 documentId로 사용** | nanoid, uuid | Mongo 기본값 활용, 별도 라이브러리 불필요. URL·WS room name 안전 |
| 문서 state 저장 형태 | **단일 `documents` 컬렉션의 `latestState` 필드(BSON `Binary`)** | 업데이트 시퀀스 append | 스냅샷(Step 5)과 책임 분리, 재접속 복원에는 최신 state 1개로 충분 |
| 저장 트리거 | **`ydoc.on('update', ...)` + 2초 debounce 후 `Y.encodeStateAsUpdate(ydoc)` 저장** | 매 업데이트 즉시 저장 | 쓰기 부하 감소. 모든 클라이언트가 끊겨도 2초 이내 마지막 변경은 디스크에 도달 |
| 영속화 결합 방식 | **`y-websocket/bin/utils`의 `setPersistence({ bindState, writeState })`** | `setupWSConnection` 래핑 | 공식 API, 연결/해제 타이밍을 유틸이 관리 |
| REST API prefix | **`/api/documents`** | GraphQL, tRPC | 규모·스펙 범위에서 REST가 충분 |
| CORS | **`cors` 미들웨어로 `http://localhost:5173` 허용** | 프록시 설정 | 최소 설정. 배포 시 env로 origin 주입 가능하게 둠 |
| 타이틀 동기화 | **`documents.title` PATCH API로 관리. Y.Doc과 분리** | Y.Text로 공유 | 타이틀은 짧은 문자열, CRDT 병합 필요성 낮음. Dashboard 목록 갱신이 단순 |
| 타이틀 저장 debounce | **에디터 `title` 입력 blur 또는 500ms debounce 후 PATCH** | 매 키 입력마다 | 과도한 요청 방지 |
| 유효 documentId 검증 | **`bindState` 호출 시 Mongo 조회 → 없으면 최소 메타로 insert** | 404 reject | 방어적이되 UI 플로우와 충돌 없음 (UI는 항상 POST로 먼저 생성) |

---

## 2. 데이터 모델

### 컬렉션: `documents`
```
{
  _id: ObjectId,
  title: string,                // 예: "Untitled Document"
  createdAt: Date,
  updatedAt: Date,
  latestState: Binary,          // Y.encodeStateAsUpdate(ydoc) 결과
}
```

- `latestState`가 없으면(신규 문서) 빈 Y.Doc으로 시작.
- 인덱스: `{ updatedAt: -1 }` (목록 정렬용).

**Step 5의 `snapshots` 컬렉션은 이번 단계에서 만들지 않는다.**

---

## 3. 백엔드 변경

### 3.1 새 파일: `backend/src/db/mongo.ts`
- `MongoClient` 싱글턴. `connect()` 함수가 한 번만 연결하고 `Db` 인스턴스 export.
- `getDocumentsCollection()` 헬퍼 제공.

### 3.2 새 파일: `backend/src/yjs/persistence.ts`
- `setPersistence` 인자 객체 생성.
- `bindState(docName, ydoc)`:
  0. **ObjectId 형식 방어**: `ObjectId.isValid(docName)`이 false면 `console.warn("[persistence] invalid docName, skipping mongo bind:", docName)` 로그만 남기고 **즉시 return** — Mongo 조회/insert도, 업데이트 리스너 등록도 하지 않는다. 해당 room은 순수 in-memory로만 동작하고, Yjs 실시간 동기화는 영향받지 않음.
  1. Mongo에서 `_id: new ObjectId(docName)` 조회.
  2. 레코드 없으면 `insertOne({ _id, title: "Untitled Document", createdAt: now, updatedAt: now })` (방어적). 있고 `latestState`가 존재하면 `Y.applyUpdate(ydoc, state.buffer)`.
  3. `ydoc.on('update', debouncedPersist)` 등록. debounce key = docName.
- `writeState(docName, ydoc)`: 마지막 flush. 연결 해제 타이밍에 `y-websocket` 유틸이 호출 → 즉시 state 저장. **여기서도 `ObjectId.isValid(docName)` 체크 후 유효할 때만 진행**.
- `debouncedPersist`는 2초 후 `Y.encodeStateAsUpdate(ydoc)` → `updateOne({ _id }, { $set: { latestState: Binary, updatedAt: now } })`.

**이 방어 코드의 이유**: 기존 Dashboard mock이 `Date.now().toString()`(숫자 13자) 같은 ID로 WS 연결을 시도할 수 있고, 향후 잘못된 URL로 직접 WS를 여는 요청이 와도 서버 크래시를 막아야 한다. 유효 ID만 Mongo에 기록되고, 잘못된 ID는 조용히 in-memory로 처리된다.

### 3.3 새 파일: `backend/src/routes/documents.ts`
Express 라우터:
- `GET /api/documents` → 정렬 `{ updatedAt: -1 }` 목록. 응답에서 `latestState`는 제외, `{ id, title, updatedAt, createdAt }`만 반환.
- `POST /api/documents` body `{ title? }` → `insertOne` 후 생성된 `{ id, title, createdAt, updatedAt }` 반환.
- `GET /api/documents/:id` → 단일 메타 조회(타이틀 초기 로딩용).
- `PATCH /api/documents/:id` body `{ title }` → title + updatedAt 갱신.

### 3.4 [backend/src/server.ts](backend/src/server.ts) 수정
- `cors()` 미들웨어 추가 (origin 허용 리스트).
- `express.json()` 파서 추가.
- `/api/documents` 라우터 마운트.
- 서버 기동 전에 `await connectMongo()` 호출.
- `setupWSConnection` 호출부 근처에 `setPersistence(persistence)` 한 번 등록.

### 3.5 의존성
- 추가: `cors`, `@types/cors`.
- Mongo 드라이버는 이미 설치됨.

### 3.6 `.env` / `.env.example` 업데이트
- `MONGO_URI=mongodb://localhost:27017` (기본 로컬 설치 기준).
- `MONGO_DB=docflow` 기본값.
- `CORS_ORIGIN=http://localhost:5173` 추가.

---

## 4. 프론트엔드 변경

### 4.1 새 파일: `frontend/src/app/lib/api.ts`
- `VITE_API_URL` env (기본 `http://localhost:1234`)을 읽는 fetch 래퍼.
- `listDocuments()`, `createDocument(title?)`, `getDocument(id)`, `updateDocument(id, patch)` 내보냄.
- 모두 JSON 요청/응답. 에러는 throw.

### 4.2 [Dashboard.tsx](frontend/src/app/components/Dashboard.tsx) 수정
- 하드코딩 mock 5개 제거.
- 마운트 시 `listDocuments()` 호출 → state 반영. 에러 시 목록 비우고 안내.
- `handleCreateDocument`: `createDocument("Untitled Document")` → 응답의 `id`로 `onOpenDocument(id)` 호출.
- `lastModified`는 API의 `updatedAt` 문자열을 `new Date(...)`로 변환해 전달.

### 4.3 [DocumentEditor.tsx](frontend/src/app/components/DocumentEditor.tsx) 수정
- 초기 타이틀 `"Product Roadmap 2026"` 하드코딩 제거.
- 마운트 시 `getDocument(documentId)` 호출 → `title` state 세팅.
- `title` 변경 시 500ms debounce 후 `updateDocument(documentId, { title })` 호출 (blur 시 즉시 한 번 더 발사해도 무방).
- Yjs 로직은 변경 없음(Step 2/3 그대로).

### 4.4 `.env` 업데이트
- `VITE_API_URL=http://localhost:1234` 추가.
- `VITE_WS_URL`은 그대로.

---

## 5. 작업 순서

1. **백엔드 Mongo 연결** — `mongo.ts` 작성, 서버 기동 시 connect 확인(로그만 출력).
2. **백엔드 persistence** — `persistence.ts` + `setPersistence` 등록. 기존 Yjs 동기화 여전히 동작하는지 두 탭 테스트.
3. **백엔드 REST API** — `documents.ts` 라우터 + server.ts 마운트. curl로 POST/GET/PATCH 수동 테스트.
4. **프론트 api.ts** — fetch 래퍼 작성(UI 연결 전 확인용).
5. **Dashboard 연동** — mock 제거 → API 기반 목록/생성. 브라우저 확인.
6. **DocumentEditor 타이틀 연동** — API로 로드·저장. 브라우저 확인.
7. **재접속 복원 테스트** — 두 탭 종료 → 재진입 시 이전 내용 유지 확인.

각 단계 사이에 최소 확인(에러 없음, 이전 기능 안 깨짐) 후 다음으로.

---

## 6. 테스트 기준 (이 단계 완료 조건)

1. **Mongo 연결**: 백엔드 기동 시 `Mongo connected to <db>` 로그, 실패 시 서버 기동 중단.
2. **영속 저장**: 두 탭 열고 타이핑 → 2초 뒤 `documents` 컬렉션 해당 레코드의 `latestState` 바이너리 크기가 0보다 큼.
3. **재접속 복원**: 두 탭 모두 종료 → 새 탭에서 같은 documentId 열기 → 이전 내용 그대로 표시.
4. **목록 API**: Dashboard가 mock 없이 실제 Mongo 문서 목록 표시. `Create New Document` → 새 레코드가 Mongo에 생기고 목록 맨 위에 추가됨.
5. **타이틀 동기화**: 한 탭에서 타이틀 변경 후 Dashboard 재진입 시 반영됨. 같은 문서를 연 다른 탭에는 **즉시 반영되지 않아도 됨** (타이틀은 Yjs 아님 — 재진입/목록 새로고침으로 반영되는 수준이면 통과).
6. **CORS**: 브라우저 콘솔에 CORS 에러 없음.

---

## 7. 이 단계에서 하지 않을 것 (의도적 제외)

- **스냅샷 컬렉션 / 버전 관리** — Step 5.
- **스냅샷 복원(room 교체)** — Step 6.
- **Redis 캐시 레이어** — Step 7.
- **문서 삭제 API** — 제안서에 없음.
- **사용자 인증 / 문서 소유자 분리** — 제안서에 없음.
- **타이틀 실시간 동기화(Yjs 또는 WS)** — 요구사항 밖, 재진입 시 최신값 보이면 충분.
- **Atlas/Docker 배포 자동화** — 개발 환경 문서만 제공.

---

위 결정 사항(특히 **ObjectId 문자열을 documentId로 사용**, **latestState 단일 필드 구조**, **타이틀을 Yjs가 아닌 REST PATCH로 관리**)을 확인해 주시면 Step 4 구현을 시작하겠습니다.
