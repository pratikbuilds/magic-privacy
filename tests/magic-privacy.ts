import * as anchor from "@coral-xyz/anchor";
import { sendAndConfirmTransaction } from "@solana/web3.js";
import { Program } from "@coral-xyz/anchor";
import { MagicPrivacy } from "../target/types/magic_privacy";
import {
  AUTHORITY_FLAG,
  createDelegatePermissionInstruction,
  getAuthToken,
  Member,
  permissionPdaFromAccount,
  TX_LOGS_FLAG,
  waitUntilPermissionActive,
} from "@magicblock-labs/ephemeral-rollups-sdk";
import nacl from "tweetnacl";

const COUNTER_SEED = "counter";

describe("magic-privacy", () => {
  const provider = anchor.AnchorProvider.env();
  anchor.setProvider(provider);

  const ER_VALIDATOR = new anchor.web3.PublicKey(
    "FnE6VJT5QNZdedZPnCoLsARgBwoE6DeJNjBs2H1gySXA"
  );
  const teeUrl = "https://tee.magicblock.app";
  const teeWsUrl = "wss://tee.magicblock.app";
  const ephemeralRpcEndpoint = (
    process.env.EPHEMERAL_PROVIDER_ENDPOINT || teeUrl
  ).replace(/\/$/, "");

  const providerEphemeralRollup = new anchor.AnchorProvider(
    new anchor.web3.Connection(
      process.env.EPHEMERAL_PROVIDER_ENDPOINT ||
        "https://devnet-as.magicblock.app/",
      {
        wsEndpoint:
          process.env.EPHEMERAL_WS_ENDPOINT ||
          "wss://devnet-as.magicblock.app/",
      }
    ),
    anchor.Wallet.local()
  );

  const program = anchor.workspace.magicPrivacy as Program<MagicPrivacy>;
  const [counterPDA] = anchor.web3.PublicKey.findProgramAddressSync(
    [Buffer.from(COUNTER_SEED)],
    program.programId
  );
  let TeeProvider;
  const permissionForCounter = permissionPdaFromAccount(counterPDA);

  console.log("Program ID: ", program.programId.toString());
  console.log("Counter PDA: ", counterPDA.toString());
  console.log("Permission for Counter: ", permissionForCounter.toString());
  console.log("Base Layer Connection: ", provider.connection.rpcEndpoint);
  console.log(
    "Ephemeral Rollup Connection: ",
    providerEphemeralRollup.connection.rpcEndpoint
  );
  console.log(`Current SOL Public Key: ${anchor.Wallet.local().publicKey}`);

  let authToken: { token: string; expiresAt: number };

  it("should create a auth token for the user", async () => {
    const ephemeralRpcEndpointAuth = teeUrl;
    authToken = await getAuthToken(
      ephemeralRpcEndpointAuth,
      provider.publicKey,
      (message: Uint8Array) =>
        Promise.resolve(
          nacl.sign.detached(message, provider.wallet.payer.secretKey)
        )
    );

    TeeProvider = new anchor.AnchorProvider(
      new anchor.web3.Connection(
        process.env.EPHEMERAL_PROVIDER_ENDPOINT ||
          `${teeUrl}?token=${authToken.token}`,
        {
          wsEndpoint:
            process.env.EPHEMERAL_WS_ENDPOINT ||
            `${teeWsUrl}?token=${authToken.token}`,
        }
      ),
      anchor.Wallet.local()
    );
  });

  it("Initialize counter on Solana", async () => {
    const start = Date.now();
    const tx = await program.methods
      .initialize()
      .accounts({
        payer: provider.wallet.publicKey,
      })
      .transaction();

    const txHash = await provider.sendAndConfirm(tx, [provider.wallet.payer], {
      skipPreflight: true,
      commitment: "confirmed",
    });
    const duration = Date.now() - start;
    console.log(`${duration}ms (Base Layer) Initialize txHash: ${txHash}`);
  });

  it("Increase Counter on Solana", async () => {
    const start = Date.now();
    const tx = await program.methods
      .increment()
      .accounts({
        counter: counterPDA,
      })
      .transaction();
    const txHash = await provider.sendAndConfirm(tx, [provider.wallet.payer], {
      skipPreflight: true,
      commitment: "confirmed",
    });
    const duration = Date.now() - start;
    console.log(`${duration}ms (Base Layer) Increment txHash: ${txHash}`);
  });

  it("delegate counter to ER", async () => {
    const start = Date.now();

    const membersForCounter: Member[] | null = [
      {
        flags: AUTHORITY_FLAG | TX_LOGS_FLAG,
        pubkey: provider.publicKey,
      },
    ];

    const createPermissionIx = await program.methods
      .createPermission(membersForCounter)
      .accounts({
        payer: provider.wallet.publicKey,
        permission: permissionForCounter,
        permissionedAccount: counterPDA,
      })
      .instruction();

    const delegatePermissionIx = createDelegatePermissionInstruction({
      payer: provider.wallet.publicKey,
      validator: ER_VALIDATOR,
      permissionedAccount: [counterPDA, false],
      authority: [provider.wallet.publicKey, true],
    });

    const delegateIx = await program.methods
      .delegate()
      .accounts({
        payer: provider.wallet.publicKey,
        pda: counterPDA,
      })
      .remainingAccounts([
        {
          pubkey: ER_VALIDATOR,
          isSigner: false,
          isWritable: false,
        },
      ])
      .instruction();

    const tx = new anchor.web3.Transaction();
    tx.add(createPermissionIx);
    tx.add(delegatePermissionIx);
    tx.add(delegateIx);

    tx.feePayer = provider.wallet.publicKey;
    const txHash = await anchor.web3.sendAndConfirmTransaction(
      provider.connection,
      tx,
      [provider.wallet.payer],
      {
        skipPreflight: true,
        commitment: "confirmed",
      }
    );

    const result = await waitUntilPermissionActive(
      ephemeralRpcEndpoint,
      counterPDA
    );
    if (result) {
      console.log("Permission is active", result);
    }
    const duration = Date.now() - start;
    console.log(
      `${duration}ms (Base Layer)Permissioned Counter Delegate txHash: ${txHash}`
    );
  });

  it("Increase counter on ER", async () => {
    const start = Date.now();
    const ix = await program.methods
      .increment()
      .accounts({
        counter: counterPDA,
      })
      .instruction();
    const tx = new anchor.web3.Transaction().add(ix);

    tx.feePayer = provider.wallet.publicKey;
    tx.recentBlockhash = (
      await TeeProvider.connection.getLatestBlockhash()
    ).blockhash;
    const txHash = await sendAndConfirmTransaction(
      TeeProvider.connection,
      tx,
      [provider.wallet.payer],
      {
        skipPreflight: true,
        commitment: "confirmed",
      }
    );
    const duration = Date.now() - start;
    console.log(`${duration}ms (ER) Increment txHash: ${txHash}`);
  });

  it("Commit counter state on ER to Solana", async () => {
    const start = Date.now();
    const ix = await program.methods
      .commit()
      .accounts({
        payer: provider.wallet.publicKey,
      })
      .instruction();
    const tx = new anchor.web3.Transaction().add(ix);

    tx.feePayer = provider.wallet.publicKey;
    tx.recentBlockhash = (
      await TeeProvider.connection.getLatestBlockhash()
    ).blockhash;
    const txHash = await sendAndConfirmTransaction(
      TeeProvider.connection,
      tx,
      [provider.wallet.payer],
      {
        skipPreflight: true,
        commitment: "confirmed",
      }
    );
    const duration = Date.now() - start;
    console.log(`${duration}ms (ER) Commit txHash: ${txHash}`);
  });

  it("Increase counter on ER (2)", async () => {
    const start = Date.now();
    const ix = await program.methods
      .increment()
      .accounts({
        counter: counterPDA,
      })
      .instruction();
    const tx = new anchor.web3.Transaction().add(ix);

    tx.feePayer = provider.wallet.publicKey;
    tx.recentBlockhash = (
      await TeeProvider.connection.getLatestBlockhash()
    ).blockhash;
    const txHash = await sendAndConfirmTransaction(
      TeeProvider.connection,
      tx,
      [provider.wallet.payer],
      {
        skipPreflight: true,
        commitment: "confirmed",
      }
    );
    const duration = Date.now() - start;
    console.log(`${duration}ms (ER) Increment (2) txHash: ${txHash}`);
  });

  it("Commit and undelegate counter on ER to Solana", async () => {
    const start = Date.now();
    const ix = await program.methods
      .undelegate()
      .accounts({
        payer: provider.wallet.publicKey,
      })
      .instruction();
    const tx = new anchor.web3.Transaction().add(ix);

    tx.feePayer = provider.wallet.publicKey;
    tx.recentBlockhash = (
      await TeeProvider.connection.getLatestBlockhash()
    ).blockhash;
    const txHash = await sendAndConfirmTransaction(
      TeeProvider.connection,
      tx,
      [provider.wallet.payer],
      {
        skipPreflight: true,
        commitment: "confirmed",
      }
    );
    const duration = Date.now() - start;
    console.log(`${duration}ms (ER) Commit+Undelegate txHash: ${txHash}`);
  });

  it("Increase counter on Solana after undelegate", async () => {
    const start = Date.now();
    const tx = await program.methods
      .increment()
      .accounts({
        counter: counterPDA,
      })
      .transaction();
    const txHash = await provider.sendAndConfirm(tx, [provider.wallet.payer], {
      skipPreflight: true,
      commitment: "confirmed",
    });
    const duration = Date.now() - start;
    console.log(
      `${duration}ms (Base Layer) Post-undelegate increment txHash: ${txHash}`
    );
  });
});
