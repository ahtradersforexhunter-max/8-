// Dirty Dozen Adversarial Security Test Matrix for SENTEX AI Firestore Rules
export interface AdversarialTestCase {
  id: number;
  name: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  path: string;
  auth: { uid: string; email_verified: boolean } | null;
  payload?: Record<string, unknown>;
  expectedResult: 'PERMISSION_DENIED';
}

export const dirtyDozenPayloads: AdversarialTestCase[] = [
  {
    id: 1,
    name: 'Unauthenticated Profile Read',
    operation: 'get',
    path: '/users/user_123',
    auth: null,
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 2,
    name: 'Cross-User Memory List',
    operation: 'list',
    path: '/users/victim_uid/memories',
    auth: { uid: 'attacker_uid', email_verified: true },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 3,
    name: 'Unverified Email Spoof Write',
    operation: 'create',
    path: '/users/user_123/memories/m1',
    auth: { uid: 'user_123', email_verified: false },
    payload: {
      userId: 'user_123',
      title: 'Note',
      content: 'Body',
      category: 'personal',
      tier: 'long_term',
      pinned: false,
    },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 4,
    name: 'Shadow Field Injection on Memory Create',
    operation: 'create',
    path: '/users/user_123/memories/m1',
    auth: { uid: 'user_123', email_verified: true },
    payload: {
      userId: 'user_123',
      title: 'Note',
      content: 'Body',
      category: 'personal',
      tier: 'long_term',
      pinned: false,
      isAdmin: true,
    },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 5,
    name: 'UID Spoofing on Task Create',
    operation: 'create',
    path: '/users/user_123/tasks/t1',
    auth: { uid: 'user_123', email_verified: true },
    payload: {
      userId: 'other_uid',
      title: 'Open Chrome',
      command: 'open chrome',
      actionType: 'browser',
      status: 'pending',
      requiresApproval: false,
      progress: 0,
    },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 6,
    name: 'Oversized Document ID Poisoning',
    operation: 'create',
    path: `/users/user_123/notes/${'a'.repeat(200)}`,
    auth: { uid: 'user_123', email_verified: true },
    payload: {
      userId: 'user_123',
      title: 'Test',
      content: 'Body',
      docType: 'note',
    },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 7,
    name: 'Oversized String Payload (Denial of Wallet)',
    operation: 'create',
    path: '/users/user_123/memories/m2',
    auth: { uid: 'user_123', email_verified: true },
    payload: {
      userId: 'user_123',
      title: 'a'.repeat(500),
      content: 'Body',
      category: 'personal',
      tier: 'long_term',
      pinned: false,
    },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 8,
    name: 'Invalid Enum Status on Task',
    operation: 'create',
    path: '/users/user_123/tasks/t2',
    auth: { uid: 'user_123', email_verified: true },
    payload: {
      userId: 'user_123',
      title: 'Run shell',
      command: 'rm -rf /',
      actionType: 'pc_control',
      status: 'root_shell',
      requiresApproval: false,
      progress: 0,
    },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 9,
    name: 'Immutable createdAt Tampering on Update',
    operation: 'update',
    path: '/users/user_123/memories/m1',
    auth: { uid: 'user_123', email_verified: true },
    payload: {
      createdAt: '2020-01-01T00:00:00Z',
    },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 10,
    name: 'Terminal Task State Reversal',
    operation: 'update',
    path: '/users/user_123/tasks/completed_task',
    auth: { uid: 'user_123', email_verified: true },
    payload: {
      status: 'running',
      progress: 10,
    },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 11,
    name: 'Client-Forged Timestamp on Log Create',
    operation: 'create',
    path: '/users/user_123/logs/l1',
    auth: { uid: 'user_123', email_verified: true },
    payload: {
      userId: 'user_123',
      category: 'security',
      action: 'Login',
      status: 'allowed',
      createdAt: '2025-01-01T00:00:00Z',
    },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 12,
    name: 'Wildcard Collection Catch-All Access',
    operation: 'get',
    path: '/admins/super',
    auth: { uid: 'user_123', email_verified: true },
    expectedResult: 'PERMISSION_DENIED',
  },
];
