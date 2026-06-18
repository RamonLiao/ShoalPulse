// Enoki sponsored-tx round-trip, shared by useManager (create_manager) and useBetBatch.
//
// Flow (spec §7.3, server holds the sponsor key + allowlist):
//   1. build the tx KIND bytes (no gas/sender) → base64
//   2. POST /api/sponsor → Enoki adds sponsor gas, returns { bytes, digest }
//   3. user wallet signs the sponsored `bytes` (zkLogin Enoki wallet or browser wallet —
//      same wallet-standard signTransaction interface)
//   4. POST /api/execute → Enoki submits with both signatures
//   5. waitForTransaction → return the parsed result for effects/events inspection
import type { SuiGrpcClient } from '@mysten/sui/grpc';
import { Transaction } from '@mysten/sui/transactions';
import { toBase64 } from '@mysten/sui/utils';

type SignTransaction = (args: { transaction: string }) => Promise<{ signature: string }>;

export interface SponsorResult {
  digest: string;
  // changedObjects created by this tx, with their Move type (via objectTypes map)
  created: { objectId: string; type: string }[];
  events: { eventType: string; json: Record<string, unknown> | null }[];
  success: boolean;
  error: unknown;
}

export async function sponsorAndExecute(
  client: SuiGrpcClient,
  tx: Transaction,
  sender: string,
  signTransaction: SignTransaction,
): Promise<SponsorResult> {
  const kindBytes = await tx.build({ client, onlyTransactionKind: true });
  const transactionKindBytes = toBase64(kindBytes);

  const sponsored = await postJson('/api/sponsor', { transactionKindBytes, sender });
  if (!sponsored?.bytes || !sponsored?.digest) {
    throw new Error(sponsored?.error ?? 'sponsor failed');
  }

  const { signature } = await signTransaction({ transaction: sponsored.bytes });

  const executed = await postJson('/api/execute', { digest: sponsored.digest, signature });
  const digest: string = executed?.digest ?? sponsored.digest;

  const result = await client.waitForTransaction({
    digest,
    include: { effects: true, events: true, objectTypes: true },
  });
  const tr = result.Transaction ?? result.FailedTransaction;
  const success = result.$kind === 'Transaction' && tr.status.success;

  const objectTypes = (tr.objectTypes ?? {}) as Record<string, string>;
  const created = (tr.effects?.changedObjects ?? [])
    .filter((o) => o.idOperation === 'Created')
    .map((o) => ({ objectId: o.objectId, type: objectTypes[o.objectId] ?? '' }));
  const events = (tr.events ?? []).map((e) => ({ eventType: e.eventType, json: e.json }));

  return { digest, created, events, success, error: tr.status.error };
}

async function postJson(url: string, body: unknown): Promise<any> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error ?? `${url} → ${res.status}`);
  return data;
}
