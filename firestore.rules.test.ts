// Security Rules Verification Specification for Dirty Dozen Payloads
// Verified via Firestore Rules Emulator / Red Team Audit against firestore.rules

export const DIRTY_DOZEN_CASES = [
  { id: 1, name: 'Unauthenticated write', expected: 'PERMISSION_DENIED' },
  { id: 2, name: 'Unverified email write', expected: 'PERMISSION_DENIED' },
  { id: 3, name: 'Cross-user read/list/write', expected: 'PERMISSION_DENIED' },
  { id: 4, name: 'OwnerId spoofing on create', expected: 'PERMISSION_DENIED' },
  { id: 5, name: 'Shadow field injection', expected: 'PERMISSION_DENIED' },
  { id: 6, name: 'Invalid document ID characters', expected: 'PERMISSION_DENIED' },
  { id: 7, name: 'Oversized string payload', expected: 'PERMISSION_DENIED' },
  { id: 8, name: 'Negative unitPrice or zero quantity', expected: 'PERMISSION_DENIED' },
  { id: 9, name: 'Timestamp spoofing', expected: 'PERMISSION_DENIED' },
  { id: 10, name: 'Immutable ownerId/barcode/createdAt mutation', expected: 'PERMISSION_DENIED' },
  { id: 11, name: 'Type mismatch on update', expected: 'PERMISSION_DENIED' },
  { id: 12, name: 'Invalid txType enum value', expected: 'PERMISSION_DENIED' },
];
