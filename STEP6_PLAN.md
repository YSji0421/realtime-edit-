# Step 6 — 스냅샷 복원 기능 구현 계획

## 목표
저장된 스냅샷 시점으로 문서 내용을 되돌린다. 복원은 접속 중인 모든 협업자에게
실시간 반영되고, 이후 새로 접속하는 클라이언트도 복원된 상태를 본다.

---

## 설계 결정 — "서버 room 교체"(원안) 폐기, "프론트 주도 복원" 채택

원래 IMPLEMENTATION_PLAN의 Step 6은 *"서버에서 새 Y.Doc 생성 → docs Map 참조 교체
→ 클라이언트 재동기화"* 였으나, 소스 분석 결과 **작동하지 않음**:

1. y-websocket v2.1.0 `setupWSConnection`은 각 연결의 메시지 리스너가 **기존 doc 변수를
   클로저로 캡처**한다(`backend/node_modules/y-websocket/bin/utils.cjs:263`).
   `docs` Map만 교체해도 접속 중인 연결은 옛 doc에 계속 쓴다 → 교체가 닿지 않음.
2. 설령 재접속을 강제해도, 클라이언트가 **기존 Y.Doc을 그대로 들고** 재연결하면 Yjs
   sync는 **양방향 머지**라 옛 상태가 다시 서버로 합쳐져 "진짜 되돌리기"가 안 된다.
3. 서버에서 in-place로 바꾸려면 ProseMirror 스키마가 필요한데, 스키마는 프론트 Tiptap에만
   있어 서버 측 내용 변환이 사실상 불가.

→ **채택: 프론트 주도 in-place 복원.** 복원 클릭 시 클라이언트가 스냅샷 내용을
ProseMirror JSON으로 변환해, 라이브 `Y.XmlFragment("default")`를 그 내용으로 덮어쓰는
**정상 Yjs 트랜잭션**을 만든다. 이 변경은:
- 일반 편집과 동일하게 **모든 접속 클라이언트에 자동 전파**(재접속 불필요)
- 가장 최신 연산이라 자연히 "승리"
- 기존 persistence debounce로 `documents.latestState`에 자동 저장 → 이후 콜드 오픈도 복원본

**근거(소스 확인)**: `@tiptap/y-tiptap` `dist/y-tiptap.cjs:1766-1806` —
`prosemirrorJSONToYXmlFragment(schema, json, fragment)`는 전달한 fragment(=ydoc 소속)를
그 doc의 `transact` 안에서 `updateYFragment` diff로 갱신한다(최소 delete/insert 생성).

---

## 변경 파일 요약

| 파일 | 변경 유형 |
|------|-----------|
| `backend/src/routes/snapshots.ts` | 엔드포인트 1개 추가 (스냅샷 바이너리 state 반환) |
| `frontend/package.json` | `@tiptap/y-tiptap` 명시적 의존성 추가 (현재 transitive) |
| `frontend/src/app/lib/api.ts` | `getSnapshotState` (바이너리 fetch) 추가 |
| `frontend/src/app/components/DocumentEditor.tsx` | 스냅샷 행에 "복원" 버튼 + `handleRestore` |

> 백엔드 서비스(`snapshotService.ts`)·persistence는 변경 없음. 복원 결과는 기존 sync/debounce
> 경로로 자동 저장되므로 별도 `latestState` 쓰기 불필요.

---

## 작업 1 — 백엔드: 스냅샷 바이너리 반환 엔드포인트

`backend/src/routes/snapshots.ts`에 추가. 기존 `getSnapshotById`(이미 `state: Uint8Array`
반환)를 재사용하므로 서비스 신규 함수 불필요.

```ts
// GET /documents/:id/snapshots/:snapshotId/state — 복원용 바이너리 state
router.get("/documents/:id/snapshots/:snapshotId/state", async (req, res) => {
  if (!ObjectId.isValid(req.params.id) || !ObjectId.isValid(req.params.snapshotId)) {
    res.status(400).json({ error: "invalid id" });
    return;
  }
  const snapshot = await getSnapshotById(req.params.snapshotId);
  if (!snapshot) {
    res.status(404).json({ error: "not found" });
    return;
  }
  res.type("application/octet-stream").send(Buffer.from(snapshot.state));
});
```

---

## 작업 2 — 프론트: 의존성 명시 (`frontend/package.json`)

`dependencies`에 추가(이미 node_modules에 3.0.3 설치 + patch-package 패치 대상이라 고정 필수):
```json
"@tiptap/y-tiptap": "3.0.3",
```
import 경로는 `@tiptap/y-tiptap`.

---

## 작업 3 — 프론트: 바이너리 fetch (`frontend/src/app/lib/api.ts`)

JSON `request` 헬퍼를 우회하고 arrayBuffer로 받는다.
```ts
export async function getSnapshotState(
  documentId: string,
  snapshotId: string,
): Promise<Uint8Array> {
  const res = await fetch(
    `${API_URL}/api/documents/${documentId}/snapshots/${snapshotId}/state`,
  );
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
  return new Uint8Array(await res.arrayBuffer());
}
```

---

## 작업 4 — 프론트: 복원 동작 (`frontend/src/app/components/DocumentEditor.tsx`)

### 4.1 import 추가
```ts
import { yDocToProsemirrorJSON, prosemirrorJSONToYXmlFragment } from "@tiptap/y-tiptap";
import { getSnapshotState } from "../lib/api"; // 기존 import 묶음에 합류
import { RotateCcw } from "lucide-react";       // 복원 아이콘
```

### 4.2 핸들러
```ts
const handleRestore = async (snapshotId: string) => {
  if (!editor) return;
  if (!window.confirm(
    "이 시점으로 되돌립니다. 현재 내용은 '복원 전 자동 백업' 스냅샷으로 저장됩니다. 계속할까요?",
  )) return;
  try {
    // 1) 되돌리기 직전 상태를 안전 백업 (실패해도 복원은 진행)
    await createSnapshot(documentId, "복원 전 자동 백업").catch(() => {});
    // 2) 스냅샷 바이너리 → 임시 Y.Doc → ProseMirror JSON
    const state = await getSnapshotState(documentId, snapshotId);
    const tmp = new Y.Doc();
    Y.applyUpdate(tmp, state);
    const json = yDocToProsemirrorJSON(tmp, "default");
    tmp.destroy();
    // 3) 라이브 fragment를 스냅샷 내용으로 교체 (내부에서 ydoc.transact + diff)
    const fragment = ydoc.getXmlFragment("default");
    prosemirrorJSONToYXmlFragment(editor.schema, json, fragment);
    //    → Collaboration 바인딩이 에디터·서버·타 클라이언트에 자동 전파
    setSnapshotToast("복원됨");
    setListOpen(false);
  } catch (err) {
    console.error("Failed to restore snapshot:", err);
    setSnapshotToast("복원 실패");
  }
};
```

### 4.3 UI
버전 기록 드롭다운의 각 행에서 휴지통(삭제) 버튼 옆에 "복원" 버튼 추가:
```tsx
<Button variant="ghost" size="icon" className="size-7 shrink-0" title="이 시점으로 복원"
  onClick={() => handleRestore(s.id)}>
  <RotateCcw className="size-3.5" />
</Button>
```

### 설계 주의
- fragment 이름은 `"default"` — Collaboration 기본값(소스 확인됨).
- `prosemirrorJSONToYXmlFragment`는 내부에서 `ydoc.transact` + `updateYFragment` diff를 수행 →
  현재 내용과의 차이만 delete/insert. 바인딩이 origin을 자기 것이 아닌 변경으로 보고 에디터에 반영.
- `editor.schema`는 스냅샷 생성 때와 동일한 StarterKit 스키마라 JSON 호환.
- 안전 백업 실패는 무시(`.catch`)하되 복원은 진행. (백업을 필수로 하려면 실패 시 중단으로 변경 가능)
- 대안: `editor.commands.setContent(json)`도 가능하나, 협업 바인딩에서 부작용 우려가 있어
  결정론적인 `prosemirrorJSONToYXmlFragment` 직접 호출을 1순위로 채택. diff가 오작동하면
  `fragment.delete(0, fragment.length)` 후 재삽입으로 폴백.

---

## 검증 시나리오
1. 문서 A에 "AAA" 입력 → 스냅샷 S1 저장
2. 이어서 "BBB" 입력 (현재 "AAABBB")
3. 버전 기록 → S1 "복원" → 에디터가 "AAA"로 되돌아감 + "복원 전 자동 백업" 스냅샷 생성됨
4. 두 번째 탭을 같은 문서로 연 상태에서 복원 → **두 탭 모두 재접속 없이 즉시 "AAA"로 수렴**
5. 모든 탭 닫고 재접속 → "AAA" 유지 (`latestState` 반영 확인)
6. 잘못된 `:id`/`:snapshotId` → 400, 없는 스냅샷 → 404
7. 회귀: 동시 편집·커서·자동 스냅샷 정상 동작

## 완료 기준 (DoD)
- [ ] `GET .../snapshots/:snapshotId/state`가 바이너리 반환 + ObjectId 가드 동작
- [ ] 복원 시 에디터 내용이 스냅샷 시점으로 **정확히 교체**(머지 아님)
- [ ] 접속 중인 모든 클라이언트에 **재접속 없이** 전파
- [ ] "복원 전 자동 백업" 스냅샷 생성
- [ ] 재접속 후에도 복원본 유지
- [ ] 기존 협업·저장 기능 회귀 없음

## 범위 밖
- diff 뷰, 부분 복원, 복원 이력 트리
- Step 7(Redis 캐시), Step 8(통합 스모크 테스트)
