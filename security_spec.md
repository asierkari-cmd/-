# Security Specification & Payload-First TDD

## 1. Data Invariants
1. **Strict Ownership Isolation**: Every document under `/users/{userId}` and its subcollections (`workOrders`, `subscriptions`, `ledgerEntries`, `calendarReminders`) is accessible ONLY by the authenticated, email-verified owner (`request.auth.uid == userId`).
2. **Parent Existence & Identity Integrity**: Every subcollection record MUST contain `ownerId == request.auth.uid` and `ownerId == userId`, immutable after creation.
3. **Temporal Integrity**: `createdAt` MUST equal `request.time` on create and remain immutable on update. `updatedAt` MUST equal `request.time` on create and update.
4. **Strict Field Allowlisting**: Extra/ghost fields (`hasOnly(...)`) are rejected on both create and action-based updates (`affectedKeys().hasOnly(...)`).
5. **Terminal State Locking**: Once a `WorkOrder` reaches `status == 'completed'` or `status == 'cancelled'`, updates are denied (deletes remain permitted for user cleanup).
6. **String Length & Format Bounds**: All document IDs match `^[a-zA-Z0-9_\-]+$` (`<= 128` chars), and all strings/numbers have strict upper and lower bounds.

## 2. Dirty Dozen Adversarial Payloads (Expected: PERMISSION_DENIED)
1. **Unauthenticated Read/Write**: `request.auth == null` attempting to read or write `/users/u1/workOrders/o1`.
2. **Unverified Email Write**: `request.auth.token.email_verified == false` attempting to create a work order.
3. **Cross-Tenant Read/List**: User `u2` attempting `list` or `get` on `/users/u1/ledgerEntries`.
4. **OwnerId Spoofing on Create**: User `u1` creating `/users/u1/workOrders/o1` with `ownerId: "u2"`.
5. **Shadow / Ghost Field Injection**: User `u1` creating a subscription with an extra field `isAdmin: true`.
6. **Oversized ID Poisoning**: Attempting `get` or `create` with `orderId` length > 128 or containing invalid characters (`../admin`).
7. **Client Timestamp Forgery**: Creating a `LedgerEntry` with `createdAt` set to a past client timestamp instead of `request.time`.
8. **Immutable Field Mutation**: Updating `ownerId` or `createdAt` on an existing `SubscriptionItem`.
9. **Terminal State Bypass**: Updating `title` or `status` on a `WorkOrder` whose existing `status` is `'completed'`.
10. **Invalid Enum Injection**: Creating a `WorkOrder` with `priority: "super_admin"` or `status: "hacked"`.
11. **Value Poisoning on Update**: Updating `amount` on `LedgerEntry` with a string `"999999"` or negative number `-50`.
12. **Oversized String Exhaustion**: Creating a `CalendarReminder` with `details` > 1000 characters.
