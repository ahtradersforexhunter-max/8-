# SENTEX AI Security Specification

## 1. Data Invariants
1. **Strict Ownership**: Every document in `/users/{userId}` and its subcollections (`/memories`, `/assistants`, `/messages`, `/tasks`, `/automations`, `/notes`, `/logs`, `/settings`) is readable and writable exclusively by the authenticated, email-verified user whose `request.auth.uid == userId`.
2. **Identity Integrity**: Every document created inside `/users/{userId}/...` must carry `userId == request.auth.uid` (or `uid == request.auth.uid` on the root profile) and `userId` / `uid` / `createdAt` are immutable after creation.
3. **Strict Key Allowlisting & Size Bounds**: Every `create` verifies `keys().hasAll(...)` and `keys().hasOnly(...)` and every `update` uses `affectedKeys().hasOnly(...)` alongside full entity validation helpers (`isValid*`). Every string field has explicit `.size()` bounds to prevent resource exhaustion.
4. **Terminal State Locking**: Tasks in `completed` or `failed` state cannot be mutated back to active execution states by client writes.
5. **Temporal Integrity**: `createdAt` and `updatedAt` must match `request.time`.
6. **Desktop & Onboarding Bounds**: `referenceImageDataUrl` is bounded at `250000` bytes and `appLockHash` (Scrypt `salt:digest` only, never plaintext PIN) is bounded at `256` bytes.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Unauthenticated Profile Read**: `{ op: "get", path: "/users/user_123", auth: null }` -> `PERMISSION_DENIED`
2. **Cross-User Memory Read**: `{ op: "list", path: "/users/victim_uid/memories", auth: { uid: "attacker_uid", email_verified: true } }` -> `PERMISSION_DENIED`
3. **Unverified Email Spoof Write**: `{ op: "create", path: "/users/user_123/memories/m1", auth: { uid: "user_123", email_verified: false }, data: { userId: "user_123", ... } }` -> `PERMISSION_DENIED`
4. **Shadow Field Injection on Memory Create**: `{ op: "create", path: "/users/user_123/memories/m1", data: { userId: "user_123", title: "x", content: "y", category: "personal", tier: "long_term", pinned: false, isAdmin: true, createdAt: "serverTimestamp", updatedAt: "serverTimestamp" } }` -> `PERMISSION_DENIED`
5. **UID Spoofing on Task Create**: `{ op: "create", path: "/users/user_123/tasks/t1", auth: { uid: "user_123", email_verified: true }, data: { userId: "other_uid", ... } }` -> `PERMISSION_DENIED`
6. **Oversized Document ID Poisoning**: `{ op: "create", path: "/users/user_123/notes/" + "a".repeat(200), ... }` -> `PERMISSION_DENIED`
7. **Oversized String Payload (Denial of Wallet)**: `{ op: "create", path: "/users/user_123/memories/m2", data: { title: "a".repeat(500), ... } }` -> `PERMISSION_DENIED`
8. **Invalid Enum Status on Task**: `{ op: "create", path: "/users/user_123/tasks/t2", data: { status: "root_shell", ... } }` -> `PERMISSION_DENIED`
9. **Immutable createdAt Tampering on Update**: `{ op: "update", path: "/users/user_123/memories/m1", data: { createdAt: "2020-01-01T00:00:00Z", updatedAt: "serverTimestamp" } }` -> `PERMISSION_DENIED`
10. **Terminal Task State Reversal**: `{ op: "update", path: "/users/user_123/tasks/completed_task", data: { status: "running", updatedAt: "serverTimestamp" } }` -> `PERMISSION_DENIED`
11. **Client-Forged Timestamp**: `{ op: "create", path: "/users/user_123/logs/l1", data: { createdAt: "2025-01-01T00:00:00Z", ... } }` -> `PERMISSION_DENIED`
12. **Wildcard Collection Catch-All Access**: `{ op: "get", path: "/admins/super", auth: { uid: "user_123", email_verified: true } }` -> `PERMISSION_DENIED`
