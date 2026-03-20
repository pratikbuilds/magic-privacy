# private-counter

**Repo:** https://github.com/pratikbuilds/private-counter

A minimal **counter** on Solana, running on **Magic Block Ephemeral Rollup (ER)** with **permissioned** access (Anchor + `ephemeral-rollups-sdk`).

## What’s inside

- **Program** (`programs/magic-privacy`) — initialize / increment, PER setup (`create_permission`), delegate, commit, undelegate.
- **Tests** (`tests/`) — base layer + TEE flow (auth, delegate, ER increments, commit, undelegate).
- **Skill** — `SKILL.md` is a reusable Cursor skill for building and testing similar PER/ER Anchor projects (copy to `~/.cursor/skills/` if you want it globally).

## Requirements

Anchor, Solana CLI, Rust toolchain as per `Anchor.toml` / `rust-toolchain.toml`. Set `ANCHOR_WALLET` / provider wallet for devnet.

## Commands

```bash
anchor build
anchor test
```

Update program id in `declare_id!`, `Anchor.toml`, and deploy keypairs before your own deploys.
