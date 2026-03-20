---
name: privacy-er-anchor
description: >-
  Author Anchor programs and TypeScript tests for Permissioned Ephemeral Rollups (PER) on Magic Block TEE:
  #[ephemeral] programs, create-permission CPI, delegate/commit/undelegate, dual RPC (base + TEE), getAuthToken,
  and correct account wiring. Use when building Solana apps that delegate state to ER with ACL, privacy-sensitive
  flows, or Magic Block tee.magicblock.app; when integrating ephemeral-rollups-sdk access-control with Anchor;
  or when the user mentions PER, TEE ER, delegate permission, or commit/undelegate from Rust/TS.
---

# Privacy + Permissioned Ephemeral Rollups (Anchor + tests)

End-to-end fundamentals for **programs** and **clients/tests** so you can reuse the same mental model on larger projects. Complements the narrower test checklist in `magicblock-per-tests` (PER/TEE client patterns).

## Mental model

1. **Base layer (Solana L1)** — Create accounts, fund users, **create permission** (ACL), **delegate** the account that will run on ER, optionally commit/undelegate when not using TEE for those steps.
2. **Permissioned account** — The PDA (or account) your program owns that you register with the **permission program** so the **TEE validator** may execute txs against it on ER.
3. **Permission PDA** — Derived from the permissioned account via SDK (`permissionPdaFromAccount(permissionedAccount)`). Not the same pubkey as the permissioned account.
4. **TEE / ER** — After `waitUntilPermissionActive`, send **business-logic** instructions (e.g. increment) on the **tokenized** TEE connection (`https://tee.magicblock.app?token=...`).
5. **Commit** — Flush delegated state from ER toward L1 (`commit_accounts`).
6. **Undelegate** — `commit_and_undelegate_accounts` with the **same delegated accounts** you pass to commit (typically your state PDA), **not** unrelated signers.

```text
L1: init → (optional L1 ops) → [createPermission → delegatePermission → delegate] → waitUntilPermissionActive(permissionedPda)
ER: app instructions → commit? → … → commit+undelegate
L1: resume normal L1 txs on undelegated account
```

## Rust / Anchor program

### Dependencies

```toml
ephemeral-rollups-sdk = { version = "0.8.x", features = ["anchor", "access-control"] }
anchor-lang = { version = "0.32.x", features = ["init-if-needed"] }
```

- **`access-control`** — `CreatePermissionCpiBuilder`, `Member`, `PERMISSION_PROGRAM_ID`.
- **`anchor`** — `#[ephemeral]`, `#[delegate]`, `#[commit]`, delegate/commit helpers.

### Program shape

- Put **`#[ephemeral]`** on the module before **`#[program]`** so the program is valid for ER.
- **`declare_id!(...)`** must match **`target/deploy/<crate>-keypair.json`** and **`Anchor.toml`** `[programs.<cluster>]` — mismatch causes `DeclaredProgramIdMismatch` at deploy/IDL upload.

### Instruction categories (typical)

| Phase        | Instruction         | Accounts pattern                                                                                                                               |
| ------------ | ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| L1 init      | `initialize`        | `init` / `init_if_needed` on your state PDA                                                                                                    |
| L1 PER setup | `create_permission` | CPI to permission program; **invoke_signed** with seeds of the **permissioned** PDA if it must sign                                            |
| L1 delegate  | `delegate`          | `#[delegate]` context; **`#[account(mut, del)]`** on the account being delegated; **validator** in **`remaining_accounts`**                    |
| ER / commit  | `commit`            | `#[commit]` context; **`commit_accounts(..., vec![&counter], magic_context, magic_program)`**                                                  |
| ER / exit    | `undelegate`        | Same account struct as commit; **`commit_and_undelegate_accounts(..., vec![&counter], ...)`** — pass **delegated state accounts**, not `payer` |

### `create_permission` CPI (important)

- **`permissioned_account`** — Client passes your PDA (the account authority for PER).
- **`permission`** — Client passes **`permissionPdaFromAccount(permissioned_account)`** from TS (or derive the same PDA in tests).
- **`permission_program`** — **`PERMISSION_PROGRAM_ID`** via `#[account(address = PERMISSION_PROGRAM_ID)]`.
- **`invoke_signed`** — Use seeds that match how the **permissioned** account is derived (e.g. `[SEED], bump`). Mismatch → CPI fails.

### `delegate`

- Delegate the **same** account type/address you used in `create_permission` as permissioned.
- **`DelegateConfig`**: pass **validator** pubkey from **`remaining_accounts.first()`** (matches TS `ER_VALIDATOR`).

### Commit / undelegate

- Reuse one **`#[commit]`** accounts struct for **`commit`**, **`undelegate`**, and optional **`increment_and_commit`**.
- **`commit_and_undelegate_accounts`**: second argument is `Vec` of **`AccountInfo`** for accounts to commit/undelegate — use **`counter.to_account_info()`** (or your state), **not** the payer alone.

### Checked math / errors

- Prefer **`ok_or(anchor_lang::error::Error::from(MyError::MathOverflow))?`** on **`Option`** — avoids **`into()`** ambiguity with **`#[error_code]`**.
- Avoid **borrow-after-move** on PDA seeds: bind **`key()`** to a **`let`** before building seed slices for **`invoke_signed`**.

## TypeScript / tests (PER + TEE)

Use **`@magicblock-labs/ephemeral-rollups-sdk`**:

- **`getAuthToken(teeBaseUrl, pubkey, sign)`** → JWT for **`?token=`** on HTTP and WS.
- **`permissionPdaFromAccount(permissionedPda)`** — permission account address.
- **`createDelegatePermissionInstruction`** — after your **`create_permission`** ix.
- **`waitUntilPermissionActive(ephemeralRpcEndpoint, permissionedPda)`** — use **base URL without token** for the first arg; second arg is the **permissioned** PDA, not the permission PDA.

**TEE transactions** (anything executed on ER):

1. Build **`Transaction`**, set **`feePayer`**, set **`recentBlockhash`** from **`TeeProvider.connection.getLatestBlockhash()`** (not L1).
2. **`sendAndConfirmTransaction(TeeProvider.connection, tx, signers, opts)`** with **`skipPreflight: true`** as needed.

Do **not** use **`TeeProvider.sendAndConfirm`** for ER txs (wrong blockhash/signing path risk).

**L1 batch** (permission + delegate in one tx):

1. `createPermission` (your program)
2. `createDelegatePermissionInstruction` (SDK)
3. `delegate` (your program) with **`remainingAccounts([{ pubkey: ER_VALIDATOR, ... }])`**

**Validator pubkey (TEE):** commonly `FnE6VJT5QNZdedZPnCoLsARgBwoE6DeJNjBs2H1gySXA` (devnet TEE ER).

For a **focused test checklist** (imports, ordering, `waitUntilPermissionActive`), prefer invoking the **`magicblock-per-tests`** skill so this file stays conceptual.

## Representative flow (tests)

Order mirrors production:

1. L1: initialize state
2. L1: business logic optional
3. L1: createPermission → delegatePermission → delegate → **waitUntilPermissionActive**
4. TEE: ER-only instructions
5. TEE: **commit** (sync state toward L1)
6. TEE: more ER ops if needed
7. TEE: **undelegate** (`commit_and_undelegate` on-chain)
8. L1: continue with normal txs

## Pitfalls (save future you)

| Issue                                         | Mitigation                                                                                                                                                                            |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DeclaredProgramIdMismatch`                   | Align **`declare_id!`**, **`Anchor.toml`**, and deploy keypair (`anchor keys list`).                                                                                                  |
| `ExternalAccountDataModified` on repeat tests | Do not replay **`createDelegatePermission`** when permission/delegation already exists; branch or use fresh keypairs / local validator.                                               |
| `InvalidWritableAccount` on ER                | Usually **not delegated** or wrong connection — complete delegate + **waitUntilPermissionActive** first.                                                                              |
| `Unknown action` / confirm on L1              | Some **`@solana/web3.js`** + Anchor **`provider.sendAndConfirm`** combos need **`sendAndConfirmTransaction`** from **`web3.js`** with explicit opts — see **`magicblock-per-tests`**. |
| Undelegate wrong behavior                     | **`commit_and_undelegate_accounts`** must list **state** accounts, not arbitrary signers.                                                                                             |

## See also

- MagicBlock ER overview: **`magicblock`** skill (delegation architecture, cranks, VRF).
