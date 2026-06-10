# AUTH 단계 — 회원가입·로그인·권한 도입 계획

## 위치 및 의도
- **순서**: Step 4 완료 → **AUTH 단계 (본 계획)** → Step 5 (스냅샷) → Step 6~8
- **이유**: Step 5/6의 데이터 모델이 사용자 식별을 전제로 굳어지므로, 인증을 선행하여 사후 마이그레이션과 e2e 재검증을 회피한다.
- **범위**: 진짜 회원가입 / 로그인 / 토큰 인증 + 문서 소유자 개념. 정교한 ACL(공유·역할)은 v1 범위 밖.

---

## 권한 모델 (단순 v1)

| 항목 | 정책 |
|------|------|
| 미인증 사용자 | 모든 API·WS 접근 차단 (401) |
| 인증된 모든 사용자 | **모든 문서를 보고 편집 가능** (회사 위키 모델) |
| 문서 소유자 | 생성한 사용자 (`ownerId` 자동 기록) |
| 문서 삭제 / 메타 PATCH | 소유자만 (403 가드) |
| 협업 (실시간 동시 편집) | 인증된 누구나 가능 — 이래야 협업 검증이 의미 있음 |

> 더 정교한 ACL(개인 문서, 명시적 공유, 역할별 권한)은 후속 단계에서 다룬다. 본 단계는 "누가 만들었나 + 인증된 사람만 접근"까지만 책임진다.

---

## 변경 파일 요약

| 파일 | 변경 유형 |
|------|-----------|
| `backend/package.json` | 의존성 추가 (`bcryptjs`, `jsonwebtoken`, `@types/*`) |
| `backend/src/config/env.ts` | `JWT_SECRET`, `JWT_EXPIRES_IN` 추가 |
| `backend/.env.example` | 동일 항목 반영 |
| `backend/src/db/mongo.ts` | `users` 컬렉션 + 인덱스, `documents`에 `ownerId` 인덱스 |
| `backend/src/middleware/auth.ts` | **신규** — JWT 검증 미들웨어 |
| `backend/src/routes/auth.ts` | **신규** — signup / login / me |
| `backend/src/routes/documents.ts` | 미들웨어 부착 + `ownerId` 필드 처리 |
| `backend/src/server.ts` | auth 라우터 마운트 + WS 업그레이드 시 토큰 검증 |
| `frontend/.env.example` | 변경 없음 |
| `frontend/src/app/lib/api.ts` | 토큰 자동 부착 + 401 처리 |
| `frontend/src/app/lib/auth.ts` | **신규** — 토큰 저장/조회/삭제, 회원가입/로그인 호출 |
| `frontend/src/app/App.tsx` | 토큰 기반 세션 관리로 전환, `me()` 자동 호출 |
| `frontend/src/app/components/LoginCard.tsx` | 실제 API 호출, 회원가입 모드 토글 |
| `frontend/src/app/components/Header.tsx` | 하드코딩된 "John Doe" → 실제 user 정보 |
| `frontend/src/app/components/DocumentEditor.tsx` | WS URL에 토큰 query 부착 |

---

## 작업 1 — 의존성 추가 (`backend/package.json`)

```bash
cd backend
npm install bcryptjs jsonwebtoken
npm install -D @types/bcryptjs @types/jsonwebtoken
```

> **bcrypt vs bcryptjs**: 네이티브 `bcrypt`는 Windows에서 빌드 이슈가 잦으므로 순수 JS인 `bcryptjs` 사용. 성능 차이는 학습/소규모 사용에서 무시 가능.

---

## 작업 2 — 환경변수 (`backend/src/config/env.ts`)

```ts
JWT_SECRET: process.env.JWT_SECRET ?? "dev-only-change-me",
JWT_EXPIRES_IN: process.env.JWT_EXPIRES_IN ?? "7d",
```

`backend/.env.example`에도 추가:
```
JWT_SECRET=replace-with-strong-random-string
JWT_EXPIRES_IN=7d
```

> 프로덕션에서는 64바이트 이상 무작위 시크릿 필수. 기본값은 시작이 죽지 않게 하려는 fallback.

---

## 작업 3 — `backend/src/db/mongo.ts`

### 3.1 users 컬렉션 추가
```ts
export interface UserDoc {
  _id: ObjectId;
  email: string;            // lowercase 정규화
  passwordHash: string;     // bcrypt
  name: string;             // 표시용 (이메일 @ 앞부분 기본값)
  color: string;            // 고정 색상 (가입 시 부여)
  createdAt: Date;
}

export function getUsersCollection(): Collection<UserDoc> {
  return getDb().collection<UserDoc>("users");
}
```

### 3.2 `connectMongo()` 내부에 인덱스 두 줄 추가
```ts
await db.collection("users").createIndex({ email: 1 }, { unique: true });
await db.collection("documents").createIndex({ ownerId: 1, updatedAt: -1 });
```

### 3.3 documents 스키마 확장
```ts
{
  _id, title, createdAt, updatedAt, latestState,
  ownerId: ObjectId    // ← 추가 (생성자 user._id)
}
```

> 기존 documents에 `ownerId`가 없는 도큐먼트가 있으면 마이그레이션 필요. 개발 단계라면 `db.documents.deleteMany({})`로 초기화 후 다시 시작하는 게 가장 단순.

---

## 작업 4 — `backend/src/middleware/auth.ts` (신규)

```ts
import type { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";
import { ObjectId } from "mongodb";
import { env } from "../config/env.js";

export interface AuthPayload {
  sub: string;       // userId hex
  email: string;
  name: string;
  color: string;
}

declare module "express-serve-static-core" {
  interface Request {
    user?: AuthPayload;
  }
}

export function authMiddleware(req: Request, res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  if (!header?.startsWith("Bearer ")) {
    res.status(401).json({ error: "missing token" });
    return;
  }
  const token = header.slice("Bearer ".length);
  const payload = verifyToken(token);
  if (!payload) {
    res.status(401).json({ error: "invalid token" });
    return;
  }
  req.user = payload;
  next();
}

export function verifyToken(token: string): AuthPayload | null {
  try {
    const decoded = jwt.verify(token, env.JWT_SECRET) as jwt.JwtPayload;
    // sub는 jsonwebtoken의 JwtPayload에서 optional이므로 명시적 가드 필요
    if (typeof decoded.sub !== "string") return null;
    if (!ObjectId.isValid(decoded.sub)) return null;
    if (typeof decoded.email !== "string" || typeof decoded.name !== "string" || typeof decoded.color !== "string") {
      return null;
    }
    return {
      sub: decoded.sub,
      email: decoded.email,
      name: decoded.name,
      color: decoded.color,
    };
  } catch {
    return null;
  }
}

export function signToken(payload: AuthPayload): string {
  return jwt.sign(payload, env.JWT_SECRET, { expiresIn: env.JWT_EXPIRES_IN });
}
```

- `req.user` 타입 확장(`declare module`)으로 타입 안전성 확보
- **`jwt.JwtPayload.sub`는 optional 타입**이므로 `as AuthPayload` 직접 캐스팅 금지 → `verifyToken` 내부에서 모든 필드를 명시적으로 typeof 검증
- `verifyToken` / `signToken` 모두 export — auth 라우터와 WebSocket 업그레이드 양쪽에서 재사용 (응집도 ↑, 추후 토큰 재발급 시 중복 방지)

---

## 작업 5 — `backend/src/routes/auth.ts` (신규)

### 5.1 색상 팔레트
```ts
// ⚠ 동기화 필요: frontend/src/app/App.tsx 의 COLOR_PALETTE 와 동일하게 유지할 것.
//   하나만 수정하면 가입자와 협업 커서의 색이 어긋날 수 있음.
const COLOR_PALETTE = [
  "#3B82F6", "#10B981", "#F59E0B", "#EF4444",
  "#8B5CF6", "#EC4899", "#14B8A6", "#F97316",
];
```
> 프론트의 [App.tsx:7-16](realtime-edit-/frontend/src/app/App.tsx#L7-L16) 팔레트와 **동일하게 유지**. 8색이라 실수로 어긋날 가능성은 낮지만, 코드 주석으로 동기화 의무를 명시해 추후 변경 시 혼선을 방지한다.

### 5.2 엔드포인트

| 메서드 | 경로 | 동작 |
|--------|------|------|
| POST | `/auth/signup` | 이메일 중복 체크 → bcrypt hash(10 rounds) → insert → JWT 발급 |
| POST | `/auth/login` | 이메일로 user 조회 → `bcrypt.compare` → JWT 발급 |
| GET | `/auth/me` | `authMiddleware` 통과 후 `req.user` 그대로 반환 |

### 5.3 signup 본문
```ts
router.post("/signup", async (req, res) => {
  const email = String(req.body?.email ?? "").trim().toLowerCase();
  const password = String(req.body?.password ?? "");
  const name = String(req.body?.name ?? "").trim() || email.split("@")[0];

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    res.status(400).json({ error: "invalid email" });
    return;
  }
  if (password.length < 8) {
    res.status(400).json({ error: "password must be >= 8 chars" });
    return;
  }

  const col = getUsersCollection();
  const exists = await col.findOne({ email });
  if (exists) {
    res.status(409).json({ error: "email already registered" });
    return;
  }

  const passwordHash = await bcrypt.hash(password, 10);
  const color = COLOR_PALETTE[Math.floor(Math.random() * COLOR_PALETTE.length)];
  const result = await col.insertOne({
    email, passwordHash, name, color, createdAt: new Date(),
  });

  const token = signToken({
    sub: result.insertedId.toHexString(), email, name, color,
  });
  res.status(201).json({ token, user: { id: result.insertedId.toHexString(), email, name, color } });
});
```

### 5.4 login 본문
```ts
router.post("/login", async (req, res) => {
  const email = String(req.body?.email ?? "").trim().toLowerCase();
  const password = String(req.body?.password ?? "");

  const user = await getUsersCollection().findOne({ email });
  if (!user) {
    res.status(401).json({ error: "invalid credentials" });   // 사용자 존재 여부 노출 방지
    return;
  }
  const ok = await bcrypt.compare(password, user.passwordHash);
  if (!ok) {
    res.status(401).json({ error: "invalid credentials" });
    return;
  }

  const token = signToken({
    sub: user._id.toHexString(), email: user.email, name: user.name, color: user.color,
  });
  res.json({ token, user: { id: user._id.toHexString(), email: user.email, name: user.name, color: user.color } });
});
```

### 5.5 me 본문
```ts
router.get("/me", authMiddleware, (req, res) => {
  const u = req.user!;
  res.json({ id: u.sub, email: u.email, name: u.name, color: u.color });
});
```

### 5.6 `signToken` 위치
`signToken`은 **작업 4의 `middleware/auth.ts`에 정의**되어 있다 (응집도 + 재사용성). `routes/auth.ts`에서는 import만 한다:
```ts
import { signToken, authMiddleware } from "../middleware/auth.js";
```

> **타이밍 공격 / 사용자 열거 방지**: 사용자가 없는 경우와 비번이 틀린 경우 모두 동일한 401 메시지("invalid credentials") 사용.

---

## 작업 6 — `backend/src/routes/documents.ts` 수정

### 6.1 라우터 전체에 미들웨어 부착
```ts
router.use(authMiddleware);
```
파일 상단 한 줄로 모든 라우트에 적용.

### 6.2 POST — `ownerId` 자동 설정
```ts
const result = await getDocumentsCollection().insertOne({
  title, createdAt: now, updatedAt: now,
  ownerId: new ObjectId(req.user!.sub),     // ← 추가
});
```

### 6.3 GET 목록 — v1은 모든 문서 표시
```ts
.find({}, { projection: { latestState: 0 } })
```
> 회사 위키 모델: 인증되면 모두 보임. 추후 `{ ownerId: req.user!.sub }`로 좁히는 옵션 가능.

### 6.4 PATCH /:id, DELETE /:id (DELETE는 본 단계에서 신설 가능) — 소유자 검증
```ts
const doc = await col.findOne({ _id: new ObjectId(req.params.id) });
if (!doc) { res.status(404).json({ error: "not found" }); return; }
if (doc.ownerId.toHexString() !== req.user!.sub) {
  res.status(403).json({ error: "forbidden" });
  return;
}
```

### 6.5 직렬화 함수에 `ownerId` 추가
```ts
{ id, title, createdAt, updatedAt, ownerId: doc.ownerId.toHexString() }
```

---

## 작업 7 — `backend/src/server.ts` 수정

### 7.1 auth 라우터 마운트
```ts
import authRouter from "./routes/auth.js";
app.use("/api/auth", authRouter);
```

### 7.2 WebSocket 업그레이드 시 토큰 검증

**핵심 원칙**: HTTP 401로 거부하면 클라이언트가 받는 close code가 `1006`(abnormal closure)이 되어 일반 네트워크 오류와 구분이 불가능 → **y-websocket의 자동 재시도 루프에 빠짐**. 이를 막으려면 **업그레이드는 일단 허용하고, 즉시 커스텀 close code(`4001`)로 닫아** 클라이언트가 명확히 인증 실패를 식별할 수 있게 한다.

```ts
import { verifyToken } from "./middleware/auth.js";

server.on("upgrade", (req, socket, head) => {
  const url = new URL(req.url ?? "/", "http://localhost");
  const token = url.searchParams.get("token");
  const payload = token ? verifyToken(token) : null;

  // 업그레이드는 허용하고, 인증 실패면 4001로 즉시 close
  // → 클라이언트가 close.code === 4001 을 보고 재시도를 멈출 수 있음
  wss.handleUpgrade(req, socket, head, (ws) => {
    if (!payload) {
      ws.close(4001, "unauthorized");
      return;
    }
    // (선택) 추후 권한 정책에 따라 documentId 접근 검증 가능
    wss.emit("connection", ws, req);
  });
});
```

> **왜 4001?** WebSocket 표준에서 4000~4999 범위는 애플리케이션이 자유롭게 정의 가능 (RFC 6455 §7.4.2). 4001을 "unauthorized" 의미로 합의해 사용한다.

> y-websocket의 `setupWSConnection`은 인증을 모르므로 **업그레이드 단계에서 막는** 것이 정석. 단, HTTP 거부 대신 close code 기반 거부를 써야 클라이언트가 재시도 루프에 빠지지 않는다.

---

## 작업 8 — `frontend/src/app/lib/auth.ts` (신규)

```ts
const TOKEN_KEY = "docflow.token";

export function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setToken(token: string): void {
  localStorage.setItem(TOKEN_KEY, token);
}

export function clearToken(): void {
  localStorage.removeItem(TOKEN_KEY);
}

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  color: string;
}

export async function signup(email: string, password: string, name?: string): Promise<{ token: string; user: AuthUser }> { /* fetch */ }
export async function login(email: string, password: string): Promise<{ token: string; user: AuthUser }> { /* fetch */ }
export async function me(): Promise<AuthUser> { /* fetch with Bearer */ }
```

> **localStorage vs sessionStorage**: 새로고침/탭 닫음 후 자동 로그인을 원하면 localStorage. 보안 우려가 더 크면 sessionStorage. v1은 학습 환경이므로 **localStorage** 권장 (XSS 위험은 인지하되 트레이드오프 수용).

---

## 작업 9 — `frontend/src/app/lib/api.ts` 수정

`request()` 함수에 토큰 자동 부착 + 401 처리:
```ts
import { getToken, clearToken } from "./auth";

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const token = getToken();
  const res = await fetch(`${API_URL}${path}`, {
    ...init,
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(init?.headers ?? {}),
    },
  });
  if (res.status === 401) {
    clearToken();
    window.location.href = "/";   // 로그인으로 리다이렉트
    throw new Error("401");
  }
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
  return res.json() as Promise<T>;
}
```

---

## 작업 10 — `frontend/src/app/App.tsx` 수정

핵심 변화: **sessionStorage 직접 저장 → 토큰 기반 + `me()` 자동 호출**.

```ts
import { getToken, clearToken, login, signup, me, AuthUser } from "./lib/auth";

export default function App() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const token = getToken();
    if (!token) { setLoading(false); return; }
    me().then(setUser).catch(() => clearToken()).finally(() => setLoading(false));
  }, []);

  if (loading) return <SplashScreen />;

  if (!user) return <LoginCard onSuccess={setUser} />;
  // ... 라우팅
}
```

- 새로고침 시 토큰이 있으면 자동으로 `GET /api/auth/me` 호출
- 토큰이 만료/무효면 `clearToken` 후 로그인 화면

---

## 작업 11 — `LoginCard.tsx` 수정

기존 가짜 로그인 → **실제 API 호출 + 회원가입 모드 토글**.

```ts
const [mode, setMode] = useState<"signin" | "signup">("signin");
const [error, setError] = useState<string | null>(null);

const handleSubmit = async (e: React.FormEvent) => {
  e.preventDefault();
  setError(null);
  try {
    const fn = mode === "signup" ? signup : login;
    const { token, user } = await fn(email, password);
    setToken(token);
    onSuccess(user);
  } catch (err: any) {
    setError(mode === "signup" ? "회원가입 실패 (이미 가입된 이메일?)" : "이메일 또는 비밀번호 오류");
  }
};
```

- "Sign up" 링크는 `setMode("signup")` 토글
- 에러 메시지는 폼 위에 인라인 표시

---

## 작업 12 — `DocumentEditor.tsx` 수정

### 12.1 WS provider URL에 token query 부착 ([line 98](realtime-edit-/frontend/src/app/components/DocumentEditor.tsx#L98))

```ts
import { getToken, clearToken } from "../lib/auth";

const provider = useMemo(() => {
  const token = getToken();
  return new WebsocketProvider(
    import.meta.env.VITE_WS_URL,
    documentId,
    ydoc,
    { params: token ? { token } : {} },     // ← y-websocket이 query string에 자동 부착
  );
}, [documentId, ydoc]);
```

> `y-websocket`의 `WebsocketProvider`는 4번째 인자로 `params`를 받아 query string에 자동으로 붙여준다.

### 12.2 close code 4001 (인증 실패) 핸들링 — **무한 재시도 차단**

서버가 인증 실패 시 `ws.close(4001)`을 보내므로, 클라이언트에서 이를 감지해 provider를 즉시 종료하고 토큰을 정리해야 한다. 그렇지 않으면 y-websocket 내부 backoff 재시도 루프에 빠진다.

```ts
useEffect(() => {
  const handleStatus = ({ status }: { status: string }) => {
    // 디버깅용 — connected / disconnected 확인
  };
  provider.on("status", handleStatus);

  // y-websocket은 내부적으로 ws 인스턴스를 보유하지만 재연결 시 교체된다.
  // 따라서 connection-close 이벤트를 직접 청취하는 것이 안전.
  const handleClose = (event: { code: number; reason: string }) => {
    if (event.code === 4001) {
      console.warn("[ws] unauthorized — clearing token and redirecting");
      provider.shouldConnect = false;     // 추가 재시도 방지
      provider.disconnect();
      clearToken();
      window.location.href = "/";
    }
  };
  provider.on("connection-close", handleClose);

  return () => {
    provider.off("status", handleStatus);
    provider.off("connection-close", handleClose);
  };
}, [provider]);
```

> **`shouldConnect = false`**: y-websocket의 재연결 루프를 비활성화하는 공식 플래그. `disconnect()`만 호출하면 다음 backoff에서 다시 연결을 시도하므로 둘 다 필요.

> **이벤트 이름**: y-websocket v2/v3 모두 `"connection-close"` 이벤트를 emit (인자는 `CloseEvent`). 만약 동작 안 하면 `provider.ws?.addEventListener('close', ...)`로 fallback 가능 (단 ws 인스턴스가 재연결 시 교체되므로 매번 부착해야 함).

---

## 작업 13 — `Header.tsx` 수정

하드코딩된 "John Doe / john@company.com" → 실제 user prop으로 대체.
```ts
export function Header({ user, onLogout }: { user: AuthUser; onLogout: () => void }) { ... }
```
- 아바타 fallback: `user.name[0].toUpperCase()`
- color는 user.color로 통일

`Dashboard.tsx`에서 `user` prop 전달.

---

## 보안 / 운영 체크리스트

| 항목 | v1 처리 |
|------|--------|
| HTTPS | 미사용 (개발 환경) — 프로덕션 시 필수 |
| JWT 시크릿 | `.env`로 분리, dev fallback 명시 |
| 토큰 만료 | `7d` (장기 학습용), 프로덕션은 `1h` + refresh token 권장 |
| CSRF | Authorization 헤더 사용 → 자동 CSRF 위험 낮음 |
| XSS | localStorage 토큰 — 입력값 sanitize, dangerouslySetInnerHTML 금지 |
| 비밀번호 정책 | 최소 8자 (단순 정책) |
| 비밀번호 해싱 | bcryptjs cost=10 |
| 사용자 열거 방지 | login에서 user 미존재 / 비번 오류 모두 같은 401 메시지 |
| Rate limiting | v1 미적용 (추후 `express-rate-limit` 권장) |

---

## 마이그레이션 / 초기화

개발 단계이므로 가장 단순한 방법:
```bash
# MongoDB shell 또는 mongosh
use docflow
db.documents.deleteMany({})
```
이후 회원가입 → 로그인 → 새 문서 생성 → ownerId 자동 부여.

기존 데이터를 보존하고 싶다면:
```js
const adminId = db.users.findOne({ email: "admin@local" })._id;
db.documents.updateMany({ ownerId: { $exists: false } }, { $set: { ownerId: adminId } });
```

---

## 검증 시나리오

### 14.1 기능 검증
1. POST `/api/auth/signup` → 201 + `{ token, user }` 반환
2. 동일 이메일 재가입 시도 → 409
3. 8자 미만 비밀번호 → 400
4. 잘못된 비밀번호 로그인 → 401 ("invalid credentials")
5. 토큰 없이 `GET /api/documents` → 401
6. 토큰으로 문서 생성 → 응답에 `ownerId` 포함
7. 다른 사용자가 PATCH 시도 → 403
8. `GET /api/auth/me` → 토큰의 user 정보 반환
9. 토큰 만료 후 호출 → 401 → 프론트에서 자동 로그아웃·리다이렉트
10. 토큰 없이 WS 연결 → 401 응답 후 즉시 종료

### 14.2 회귀 검증
11. 두 명 회원가입 → 같은 문서를 동시 편집 → CRDT 동기화 정상, 커서에 각자 user.name 표시
12. 새로고침 → `me()` 자동 호출 → 로그인 유지
13. 로그아웃 → localStorage 토큰 제거 + 로그인 화면 복귀
14. 백엔드 콘솔에 `"Yjs was already imported"` 경고 없음 (기존 createRequire 패턴 그대로 유지)

### 14.3 엣지 케이스
15. JWT 시크릿이 dev fallback일 때 콘솔 경고 출력 (선택)
16. **WS 토큰 무효 시 무한 재시도 차단 검증 (중요)**:
    - 잘못된 토큰으로 에디터 접속 → 서버가 `ws.close(4001)` 응답
    - 클라이언트 콘솔에 `"[ws] unauthorized — clearing token and redirecting"` 한 번만 출력
    - 네트워크 탭에서 WebSocket 재연결 시도가 **추가로 발생하지 않음** (shouldConnect=false 효과)
    - localStorage에서 토큰 제거 + 로그인 화면 자동 리다이렉트
17. 토큰 만료 도중 편집 중인 경우 → 다음 sync 시점에 4001 발생 → 동일 핸들링

---

## 완료 기준 (DoD)

- [ ] `users` 컬렉션 + email unique 인덱스 생성
- [ ] 회원가입 / 로그인 / me API 동작
- [ ] documents에 `ownerId` 자동 기록
- [ ] PATCH/DELETE는 소유자만 가능 (403 가드)
- [ ] 모든 `/api/documents/*` 라우트가 401 가드 적용
- [ ] WebSocket 업그레이드 시 토큰 검증 (**HTTP 401이 아닌 `ws.close(4001)` 패턴**)
- [ ] 클라이언트가 close code 4001 수신 시 `shouldConnect=false` + `disconnect()` + 토큰 정리 + 리다이렉트
- [ ] 잘못된 토큰으로 WS 접속 시 **재연결 시도가 추가로 발생하지 않음** (네트워크 탭 검증)
- [ ] 프론트 LoginCard 실제 API 연결 + 회원가입 모드
- [ ] 새로고침 시 me() 자동 호출로 로그인 유지
- [ ] Header에 실제 user 정보 표시
- [ ] 두 사용자 동시 편집 e2e 정상

---

## 다음 단계 (Step 5와의 연결)

본 단계 완료 후 Step 5 시작 시점에 [STEP5_PLAN.md](realtime-edit-/STEP5_PLAN.md)에 다음 추가 적용:

| 위치 | 추가 변경 |
|------|----------|
| `SnapshotDoc` 스키마 | `createdBy: ObjectId` 필드 추가 |
| `saveSnapshot` 시그니처 | `createdBy: string` 인자 추가 (auto는 `system` 또는 마지막 awareness 사용자) |
| `routes/snapshots.ts` | 모든 라우트에 `authMiddleware` 부착, POST 시 `req.user.sub` 사용 |
| 프론트 드롭다운 | 각 항목에 `createdByName` 표시 |

이는 본 계획서 완료 후 STEP5_PLAN.md를 한 번 더 보강하는 형태로 반영한다.

---

## 보강 사항 (선행 검토 반영분)

| # | 잠재 함정 | 대응 |
|---|---|---|
| 1 | bcrypt 네이티브 빌드 실패 (Windows) | bcryptjs 사용 |
| 2 | JWT 시크릿 누락 시 시작 실패 | dev fallback + 운영 체크리스트 명시 |
| 3 | Dashboard/Editor가 user 없이도 렌더 시도 | `App.tsx`에서 loading 게이트 처리 |
| 4 | **y-websocket이 인증 실패에도 무한 재시도** | **서버: HTTP 401 거부 ❌ → `ws.close(4001)` ✓ / 클라이언트: close.code===4001 감지 후 `shouldConnect=false` + `disconnect()` + 토큰 정리** (작업 7.2 + 12.2) |
| 5 | 사용자 열거 공격 (login 응답 차이) | 모든 실패 케이스 동일 메시지 |
| 6 | 기존 documents에 `ownerId` 없음 | 개발 단계이므로 deleteMany 권장 또는 admin 백필 |
| 7 | Express의 `req.user` 타입 | `declare module`로 타입 확장 |
| 8 | 프론트 `Header.tsx`의 하드코딩 정보 | user prop으로 교체 (작업 13) |
| 9 | WS URL에 토큰 노출 (서버 로그/이력) | 학습 단계 허용. 프로덕션은 cookie + ticket exchange 패턴 권장 |
| 10 | 색상 팔레트 중복 정의 | 백엔드/프론트 동일 배열 유지 — 양쪽 코드에 동기화 의무 주석 명시 (작업 5.1) |
| 11 | **`jwt.JwtPayload.sub`가 optional** → 직접 캐스팅 위험 | `verifyToken` 내부에서 `typeof sub === "string"` + `ObjectId.isValid` + 모든 필드 typeof 가드 (작업 4) |
| 12 | `signToken` 중복 정의 위험 (재발급 시) | `middleware/auth.ts`에 위치, `routes/auth.ts`는 import만 (작업 4 + 5.6) |
