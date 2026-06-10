# Step 5 — 스냅샷 저장 기능 구현 계획 (보강판)

## 사전 해결 완료 (검토 이슈 1~4) — 2026-06-10

착수 전 발견된 4개 이슈를 먼저 해결했다. 아래 항목은 **이미 코드/문서에 반영됨**.

| # | 이슈 | 해결 |
|---|------|------|
| 1 | `mongo.ts` 에 `ObjectId` import 누락 | `import { ..., ObjectId } from "mongodb"` 추가 + `SnapshotDoc`/`getSnapshotsCollection`/`snapshots` 인덱스 구현 완료 ([mongo.ts](backend/src/db/mongo.ts)) |
| 2 | `documentId` 타입(string vs ObjectId) 비일관 | **string 으로 통일** 확정. `SnapshotDoc` 주석 + [PROGRESS_REPORT.md](PROGRESS_REPORT.md) ERD 정정 |
| 3 | POST 스냅샷이 메모리에 열린 문서만 가능(404) | `snapshotService.loadLatestState()` 로 **Mongo `latestState` 폴백** 구현 → 편집기를 안 연 문서도 스냅샷 가능. `saveSnapshot` 을 **state 기반**으로 분리 |
| 4 | y-websocket 버전 불일치 + `docs` 키 의존 | 소스로 검증: [utils.cjs:257](backend/node_modules/y-websocket/bin/utils.cjs#L257) `docName=(req.url||'').slice(1).split('?')[0]`, [utils.cjs:68](backend/node_modules/y-websocket/bin/utils.cjs#L68) `exports.docs` → 키 = `documentId` **일치 확인**. 추가로 #3 폴백이 키 어긋남 안전망 역할 |

> 결과: `backend/` 가 `tsc --noEmit` 통과. `snapshotService.ts` 완성, 데이터 계층 준비됨.
> **남은 Step 5 작업**: 자동 트리거(작업 1·4), 라우트(작업 5·6), 프론트(작업 7·8).
> 아래 본문 중 작업 3·5.3 은 위 해결에 맞춰 갱신됨.

---

## 목표
DocFlow에 **특정 시점의 Y.Doc 상태를 별도 보관하는 스냅샷 기능**을 추가한다.
현재 `persistence.ts`는 `documents.latestState` 한 필드만 덮어쓰지만, 이번 단계에서는 시점별 상태를 `snapshots` 컬렉션에 누적 저장한다.
복원(restore)은 Step 6에서 처리하며, 본 단계는 **저장 + 목록 조회 + 자동 트리거**까지만 다룬다.

---

## 변경 파일 요약

| 파일 | 변경 유형 |
|------|-----------|
| `backend/src/config/env.ts` | 항목 추가 |
| `backend/src/db/mongo.ts` | 함수·인덱스 추가 (기존 로직 유지) |
| `backend/src/yjs/snapshotService.ts` | **신규** |
| `backend/src/yjs/persistence.ts` | 자동 스냅샷 훅 + counter 정리 (기존 로직 유지) |
| `backend/src/routes/snapshots.ts` | **신규** |
| `backend/src/server.ts` | 라우터 마운트 2줄 |
| `frontend/src/app/lib/api.ts` | 함수 추가 |
| `frontend/src/app/components/DocumentEditor.tsx` | UI 추가 |

---

## 작업 1 — `backend/src/config/env.ts`

`SNAPSHOT_INTERVAL` 환경변수를 추가한다 (자동 스냅샷 주기).

```ts
SNAPSHOT_INTERVAL: Number(process.env.SNAPSHOT_INTERVAL ?? 100),
```

- 기본값 100 (Yjs `update` 이벤트 기준)
- 검증 시에는 임시로 `SNAPSHOT_INTERVAL=5` 등으로 낮춰 빠르게 트리거 가능

---

## 작업 2 — `backend/src/db/mongo.ts`

기존 `connectMongo()` 함수에 **인덱스 생성 한 줄만** 추가하고, snapshots 컬렉션 getter를 신규 export.

### 2.1 `connectMongo()` 내부에 추가
```ts
await db.collection("snapshots").createIndex({ documentId: 1, createdAt: -1 });
```
documents 인덱스 생성 라인 바로 아래.

### 2.2 컬렉션 getter 신규 추가
```ts
export interface SnapshotDoc {
  _id: ObjectId;
  documentId: string;
  label: string | null;
  triggeredBy: "manual" | "auto";
  createdAt: Date;
  state: Buffer;
}

export function getSnapshotsCollection(): Collection<SnapshotDoc> {
  return getDb().collection<SnapshotDoc>("snapshots");
}
```

### 2.3 컬렉션 스키마
```
{
  _id:          ObjectId,
  documentId:   string,                         // documents._id의 hex 문자열
  label:        string | null,                  // 수동 저장 시 사용자 입력, 없으면 null
  triggeredBy:  "manual" | "auto",
  createdAt:    Date,                           // ISO 직렬화 시점에 변환
  state:        Binary                          // Y.encodeStateAsUpdate(ydoc) 결과
}
```

---

## 작업 3 — `backend/src/yjs/snapshotService.ts` (신규)

### 3.1 yjs import — **createRequire 패턴 필수**
```ts
import { createRequire } from "node:module";
import { ObjectId } from "mongodb";
import { getSnapshotsCollection } from "../db/mongo.js";

const require = createRequire(import.meta.url);
const Y = require("yjs") as typeof import("yjs");
```

> **이유**: `package.json`이 `"type": "module"`이므로 ESM `import * as Y from "yjs"`를 쓰면 Node가 별도 모듈 인스턴스를 만들어 "Yjs was already imported" 경고가 발생한다. `persistence.ts`와 **동일한 yjs 인스턴스를 공유**하기 위해 동일한 createRequire 패턴을 사용한다.

### 3.2 타입 정의
```ts
export interface SnapshotMeta {
  id: string;
  documentId: string;
  label: string | null;
  triggeredBy: "manual" | "auto";
  createdAt: Date;
}

export interface SnapshotFull extends SnapshotMeta {
  state: Uint8Array;
}
```

### 3.3 `saveSnapshot` (✅ 구현됨 — state 기반으로 변경)
> 이슈 #3 해결로 **Y.Doc 이 아닌 state 바이트열**을 받도록 시그니처를 분리했다.
> 자동 트리거는 라이브 ydoc 을 `encodeState(ydoc)` 로 인코딩해 넘기고, 수동 트리거는
> 메모리에 없으면 `loadLatestState()` 폴백 결과를 넘긴다.
```ts
export function encodeState(ydoc: YDoc): Uint8Array            // Y.encodeStateAsUpdate 래퍼
export function loadLatestState(documentId: string): Promise<Uint8Array | null>  // #3 폴백
export function saveSnapshot(
  documentId: string,
  state: Uint8Array,
  triggeredBy: "manual" | "auto",
  label?: string,
): Promise<string>
```

구현 요건:
1. `ObjectId.isValid(documentId)` 검사 — invalid면 즉시 throw
2. 인코딩은 호출부 책임: 자동=`encodeState(ydoc)`, 수동=`loadLatestState()`. `saveSnapshot` 내부에선 받은 `state` 를 `Buffer.from(state)` 로만 변환
3. `getSnapshotsCollection().insertOne({ documentId, label: label ?? null, triggeredBy, createdAt: new Date(), state: Buffer })`
4. **Retention (race-safe)**: 최신 50개만 남기고 오래된 초과분 삭제.
   ⚠ 정렬은 **내림차순(`createdAt: -1`)** 이어야 한다. 오름차순으로 하면 skip이 오래된 50개를
   건너뛰어 *최신* 항목이 삭제 대상이 되어, 50개 초과 시 방금 저장한 스냅샷이 즉시 지워진다.
   ```ts
   const overflow = await col
     .find({ documentId }, { projection: { _id: 1 } })
     .sort({ createdAt: -1, _id: -1 })   // 최신 우선 + 동률 결정적
     .skip(50)                            // 최신 50개 유지, 나머지(오래된 것) 삭제
     .toArray();
   if (overflow.length > 0) {
     await col.deleteMany({ _id: { $in: overflow.map((d) => d._id) } });
   }
   ```
   → `findOne + deleteMany` 분리보다 동시성에서 안전.
5. 반환: `result.insertedId.toHexString()`

### 3.4 `listSnapshots`
```ts
listSnapshots(documentId: string): Promise<SnapshotMeta[]>
```
- `ObjectId.isValid` 검사
- `find({ documentId }, { projection: { state: 0 } }).sort({ createdAt: -1 }).toArray()`
- `_id` → `id` (hex) 변환해서 반환

### 3.5 `getSnapshotById`
```ts
getSnapshotById(snapshotId: string): Promise<SnapshotFull | null>
```
- `ObjectId.isValid` 검사 — invalid면 `null` 반환
- `findOne({ _id: new ObjectId(snapshotId) })`
- `state` 필드는 Mongo Binary → **Uint8Array**로 변환:
  ```ts
  const raw = doc.state as unknown;
  const bytes: Uint8Array =
    raw instanceof Uint8Array ? raw : (raw as { buffer: Uint8Array }).buffer;
  ```
  ⚠ `{ type: 'Buffer', data: [...] }` 형태로 그대로 직렬화하지 말 것.
- 없으면 `null` 반환

> Step 5에서는 외부 API로 노출되지 않지만, Step 6 복원 로직이 직접 import해서 사용한다.

---

## 작업 4 — `backend/src/yjs/persistence.ts`

기존 로직(debounce flush 등)을 그대로 두고 **자동 스냅샷 훅과 counter 관리**만 추가한다.

### 4.1 파일 상단에 추가
```ts
import { saveSnapshot, encodeState } from "./snapshotService.js";
import { env } from "../config/env.js";

const updateCounters = new Map<string, number>();
```

### 4.2 `bindState` 내부의 `ydoc.on("update", ...)` 핸들러 확장
```ts
ydoc.on("update", () => {
  scheduleFlush(docName, ydoc);

  const next = (updateCounters.get(docName) ?? 0) + 1;
  updateCounters.set(docName, next);
  if (next % env.SNAPSHOT_INTERVAL === 0) {
    saveSnapshot(docName, encodeState(ydoc), "auto").catch((err) =>
      console.error("[snapshot] auto save failed:", err),
    );
  }
});
```
- **fire-and-forget이지만 반드시 `.catch()` 부착** → unhandledRejection 방지
- `applyUpdate`(L55)는 핸들러 등록 *전*이므로 초기 로드는 counter에 반영되지 않음 (의도된 동작)

### 4.3 `writeState` 내부에 counter 정리 추가
```ts
updateCounters.delete(docName);
```
연결이 모두 끊겨 Y.Doc이 폐기될 때 Map 누수 방지.

---

## 작업 5 — `backend/src/routes/snapshots.ts` (신규)

Express Router로 4개 엔드포인트. 모든 `:id`, `:snapshotId`는 `ObjectId.isValid`로 가드.

### 5.1 docs Map import (createRequire 사용) + 서비스 import
```ts
import { createRequire } from "node:module";
import { ObjectId } from "mongodb";
import {
  saveSnapshot, encodeState, loadLatestState, listSnapshots, getSnapshotById,
} from "../yjs/snapshotService.js";
const require = createRequire(import.meta.url);
const { docs } = require("y-websocket/bin/utils") as {
  docs: Map<string, { name: string } & import("yjs").Doc>;
};
```

### 5.2 엔드포인트

| 메서드 | 경로 | 동작 |
|--------|------|------|
| GET | `/documents/:id/snapshots` | `listSnapshots(id)` |
| POST | `/documents/:id/snapshots` | 메모리 ydoc 있으면 `encodeState`, 없으면 `loadLatestState` 폴백 → `saveSnapshot(id, state, 'manual', label)` |
| GET | `/documents/:id/snapshots/:snapshotId` | 메타만 (state 제외) |
| DELETE | `/documents/:id/snapshots/:snapshotId` | 단건 삭제 |

### 5.3 POST 상세
```ts
router.post("/documents/:id/snapshots", async (req, res) => {
  if (!ObjectId.isValid(req.params.id)) {
    res.status(400).json({ error: "invalid id" });
    return;
  }
  const label =
    typeof req.body?.label === "string" ? req.body.label : undefined;

  // 이슈 #3 해결: 메모리에 있으면 라이브 ydoc, 없으면 Mongo latestState 폴백
  const ydoc = docs.get(req.params.id);
  const state = ydoc ? encodeState(ydoc) : await loadLatestState(req.params.id);
  if (!state) {
    res.status(404).json({ error: "no content to snapshot" });
    return;
  }
  try {
    const snapshotId = await saveSnapshot(req.params.id, state, "manual", label);
    res.status(201).json({ snapshotId });
  } catch (err) {
    console.error("[snapshot] manual save failed:", err);
    res.status(500).json({ error: "snapshot failed" });
  }
});
```

> **`docs` Map의 키 확인**: y-websocket은 `req.url`(예: `/<documentId>`)을 키로 사용한다. 클라이언트는 [DocumentEditor.tsx:98](realtime-edit-/frontend/src/app/components/DocumentEditor.tsx#L98)에서 `new WebsocketProvider(VITE_WS_URL, documentId, ydoc)`로 연결하므로 키가 정확히 `documentId`로 일치한다. 첫 동작 확인 시 `console.log([...docs.keys()])`로 한 번 검증 권장.

### 5.4 GET 단건
- `getSnapshotById` 결과에서 `state`를 분해 후 메타만 응답
- 없으면 404

### 5.5 DELETE
- `ObjectId.isValid(:snapshotId)` 가드
- `deleteOne({ _id })`
- `{ deleted: true }` 반환

---

## 작업 6 — `backend/src/server.ts`

기존 코드 끝부분의 라우터 마운트 영역에 **2줄만** 추가.

```ts
import snapshotsRouter from "./routes/snapshots.js";
// ...
app.use("/api", snapshotsRouter);
```

> 기존 [server.ts:26](realtime-edit-/backend/src/server.ts#L26)의 `app.use('/api/documents', documentsRouter)`와 충돌하지 않는다. Express는 prefix 매칭이 가장 구체적인 라우터부터 순회하지 않으므로 등록 순서는 무관하지만, **snapshotsRouter를 documentsRouter 바로 아래**에 두어 가독성 유지.

---

## 작업 7 — `frontend/src/app/lib/api.ts`

기존 함수는 건드리지 않고 아래 추가.

```ts
export interface SnapshotMeta {
  id: string;
  documentId: string;
  label: string | null;
  triggeredBy: "manual" | "auto";
  createdAt: string;
}

export function listSnapshots(documentId: string): Promise<SnapshotMeta[]> {
  return request<SnapshotMeta[]>(`/api/documents/${documentId}/snapshots`);
}

export function createSnapshot(
  documentId: string,
  label?: string,
): Promise<{ snapshotId: string }> {
  return request<{ snapshotId: string }>(
    `/api/documents/${documentId}/snapshots`,
    {
      method: "POST",
      body: JSON.stringify({ label }),
    },
  );
}
```

---

## 작업 8 — `frontend/src/app/components/DocumentEditor.tsx`

기존 에디터 로직(Y.Doc, provider, Tiptap 등)은 그대로 두고 **toolbar 우측 영역에 두 개의 버튼과 드롭다운 상태**만 추가한다.

### 8.1 추가 상태
```ts
const [snapshotToast, setSnapshotToast] = useState<string | null>(null);
const [snapshotList, setSnapshotList] = useState<SnapshotMeta[] | null>(null);
const [listOpen, setListOpen] = useState(false);
const dropdownRef = useRef<HTMLDivElement>(null);
```

### 8.2 "스냅샷 저장" 버튼
- `window.prompt("스냅샷 라벨을 입력하세요 (취소하면 저장 안 함)")`
- 반환이 `null`이면 중단, 빈 문자열은 허용 (label은 `""` 그대로 전송)
- `createSnapshot(documentId, label)` 호출
- 성공: `setSnapshotToast("스냅샷 저장됨")` → 2초 후 `null`
- 실패: `console.error`

### 8.3 "스냅샷 목록" 버튼
- 클릭 시 `listSnapshots(documentId)` 호출, 결과 저장 + `setListOpen(true)`
- 드롭다운 항목:
  - **제목**: `label || "자동 저장"`
  - **시간**: `date-fns`의 `format(new Date(createdAt), "yyyy-MM-dd HH:mm:ss")`
  - **배지**: `triggeredBy === "auto"`면 회색, `"manual"`이면 파란색
- 복원 버튼은 **이번 단계에서 구현하지 않음** (Step 6)

### 8.4 외부 클릭 감지
```ts
useEffect(() => {
  if (!listOpen) return;
  const onClick = (e: MouseEvent) => {
    if (!dropdownRef.current?.contains(e.target as Node)) setListOpen(false);
  };
  document.addEventListener("mousedown", onClick);
  return () => document.removeEventListener("mousedown", onClick);
}, [listOpen]);
```

### 8.5 토스트 자동 사라짐
```ts
useEffect(() => {
  if (!snapshotToast) return;
  const t = setTimeout(() => setSnapshotToast(null), 2000);
  return () => clearTimeout(t);
}, [snapshotToast]);
```

### 8.6 배치
toolbar 기존 4개 버튼(Bold/Italic/List/Code) 우측에 `Separator` 후 두 버튼 추가. 자동 트리거되는 항목은 빠르게 누적될 수 있으므로 드롭다운에 `max-h-80 overflow-y-auto` 부여.

---

## 검증 시나리오

### 9.1 기능 검증
1. 서버 재시작 → MongoDB에 `snapshots` 컬렉션과 `{documentId:1, createdAt:-1}` 인덱스가 자동 생성됨
2. 에디터에서 "스냅샷 저장" → `snapshots` 컬렉션에 `triggeredBy:"manual"` 도큐먼트 1건 삽입
3. "스냅샷 목록" 버튼 → 드롭다운에 방금 저장한 스냅샷 표시
4. 에디터에서 충분히 입력해 `SNAPSHOT_INTERVAL`만큼 update 발생 → `triggeredBy:"auto"` 자동 생성
   - **테스트 팁**: `.env`에 `SNAPSHOT_INTERVAL=5`로 임시 설정해 빠르게 검증
5. `GET /api/documents/:id/snapshots` 200 + 배열 응답
6. `DELETE /api/documents/:id/snapshots/:snapshotId` → `{deleted:true}` + Mongo에서 삭제 확인
7. 50개 retention: `SNAPSHOT_INTERVAL=2`로 낮추고 60회 입력 → 컬렉션 도큐먼트 수 ≤ 50 확인

### 9.2 회귀 검증
8. 두 탭에서 동일 문서 편집 → 실시간 동기화·다중 커서 정상
9. 서버 콘솔에 `"Yjs was already imported"` 경고 **출력 없음**
10. 모든 클라이언트 탭 닫은 후 다시 열기 → MongoDB `latestState`로부터 정상 복원 (기존 영속화 동작 유지)

### 9.3 엣지 케이스
11. POST 스냅샷을 메모리에 안 올라온 문서로 호출 (#3 폴백):
    - `latestState` 가 있으면 → **201** (Mongo 영속 state 로 스냅샷 생성)
    - 한 번도 편집된 적 없어 `latestState` 가 없으면 → **404** `{error:"no content to snapshot"}`
12. `:id`나 `:snapshotId`에 잘못된 ObjectId 문자열 → 400
13. 자동 스냅샷 저장 중 일시 DB 오류 → 콘솔 로그만 남고 프로세스가 죽지 않음 (`.catch` 효과)

---

## 완료 기준 (DoD)

- [ ] `snapshots` 컬렉션과 복합 인덱스가 자동 생성된다
- [ ] 수동 스냅샷 저장 / 목록 조회 / 삭제 API 4개가 정상 동작한다
- [ ] `SNAPSHOT_INTERVAL`마다 자동 스냅샷이 생성된다
- [ ] 50개 초과 시 오래된 스냅샷이 자동 정리된다
- [ ] 자동 스냅샷 실패 시 unhandledRejection 없이 로그만 남는다
- [ ] `updateCounters` Map이 연결 종료 시 정리된다
- [ ] 기존 실시간 협업·MongoDB 영속화가 그대로 동작한다
- [ ] "Yjs was already imported" 경고가 발생하지 않는다
- [ ] 프론트엔드 toolbar에 저장 버튼·목록 드롭다운·토스트가 추가된다

---

## 보강 사항 요약 (1차 리뷰 → 본 계획서 반영분)

| # | 1차 계획 누락 | 본 계획서 보강 |
|---|---|---|
| 1 | TypeScript 시그니처 느슨 (`Promise`만) | 명시적 제네릭 (`Promise<string>`, `Promise<SnapshotMeta[]>` 등) |
| 2 | Retention의 race condition | `skip(50)`+`deleteMany` 단일 쿼리 패턴 |
| 3 | fire-and-forget의 unhandledRejection | `.catch()` 부착 명시 |
| 4 | `updateCounters` Map 누수 | `writeState`에서 `delete` |
| 5 | `SNAPSHOT_INTERVAL` env 추가 위치 미명시 | 작업 1로 분리 |
| 6 | `:id` / `:snapshotId` 검증 누락 | 모든 라우트에 `ObjectId.isValid` 가드 |
| 7 | `label` 타입 가드 | `typeof === "string"` 체크 |
| 8 | `snapshotService.ts`의 yjs 타입 import | `as typeof import("yjs")` 패턴 명시 |
| 9 | `docs` Map 키 검증 절차 | 첫 동작 시 `console.log([...docs.keys()])` 권장 |
| 10 | 검증 효율성 | `SNAPSHOT_INTERVAL=5` 등으로 임시 단축 권장 |
