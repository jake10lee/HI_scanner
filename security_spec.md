# Firestore Security Specification

## 1. Data Invariants
1. Every document under `/users/{userId}/products/{barcode}` and `/users/{userId}/ledger/{entryId}` is strictly owned by `userId` (`request.auth.uid == userId` and `email_verified == true`).
2. Every document must store `ownerId == request.auth.uid` and `ownerId` is immutable after creation.
3. All `barcode` and path IDs must match `^[a-zA-Z0-9_\-]+$` with length <= 128 (barcode <= 64).
4. Timestamps (`createdAt`, `updatedAt`) must equal `request.time` on create; `createdAt` is immutable on update and `updatedAt == request.time`.
5. No unvalidated shadow fields are allowed (`keys().hasOnly(...)` on create, `affectedKeys().hasOnly(...)` on update).

## 2. The "Dirty Dozen" Payloads
1. Unauthenticated create on `/users/userA/ledger/entry1`.
2. Unverified email (`email_verified: false`) create on `/users/userA/ledger/entry1`.
3. Cross-user read/list/write: `userB` accessing `/users/userA/ledger/entry1`.
4. Identity spoofing: `userA` creating a ledger entry with `ownerId: "userB"`.
5. Shadow field injection: adding `isAdmin: true` or `extraField: "x"` on create.
6. ID poisoning: creating `/users/userA/products/bad..id$with#chars` or 1.5KB ID.
7. Oversized string DoS: setting `productName` > 120 chars or `memo` > 200 chars.
8. Negative price/quantity tampering: `unitPrice: -500` or `quantity: 0`.
9. Client timestamp spoofing: setting `createdAt` to a past date instead of `request.time`.
10. Immutable field mutation: updating `ownerId`, `barcode`, or `createdAt` on an existing entry.
11. Unbounded/type-mismatched update: updating `unitPrice` to `"1000"` (string instead of number).
12. Invalid `txType` enum: setting `txType: "hack"` instead of `"purchase" | "sale" | "inventory"`.
