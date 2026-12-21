import { DomainError } from '../errors.js';
import {
  responses,
  receiptResults,
  type ResponseSchema,
  type PlayerMutationRequest,
  type ReceiptResults,
  type StatusReceiptAction,
} from '@hifuu/shared';
import { and, eq, isNotNull, lte } from 'drizzle-orm';
import { db, sqlite } from '../db/client.js';
import { mutationResults } from '../db/schema.js';

const resultSchemas = {
  ...receiptResults,
  'open-chest': responses.openChest,
  'craft-pack': responses.craftPack,
  salvage: responses.salvageDuplicates,
  'market-exchange': responses.exchangePacks,
  'market-restock': responses.restock,
  'gift-redeem': responses.redeemGift,
  'gift-cancel': responses.cancelGift,
} satisfies Record<keyof ReceiptResults | StatusReceiptAction, ResponseSchema<unknown>>;
type PlayerMutationAction = keyof typeof resultSchemas;
type Results = { [A in PlayerMutationAction]: ReturnType<(typeof resultSchemas)[A]['parse']> };
const validators: { [A in PlayerMutationAction]: ResponseSchema<Results[A]> } = resultSchemas;

const receiptCutoff = (now = Math.floor(Date.now() / 1000)) => now - 7 * 86400;

// The key survives compaction so delayed retries can never spend twice.
export function compactExpiredReceipts(now: number) {
  db.update(mutationResults)
    .set({ inputJson: null, resultJson: null })
    .where(and(isNotNull(mutationResults.resultJson), lte(mutationResults.createdAt, receiptCutoff(now))))
    .run();
}

function findReceipt(userUin: string, action: PlayerMutationAction, requestId: string) {
  return db
    .select()
    .from(mutationResults)
    .where(
      and(
        eq(mutationResults.userUin, userUin),
        eq(mutationResults.action, action),
        eq(mutationResults.requestId, requestId),
      ),
    )
    .get();
}

export function readReceipt(userUin: string, action: PlayerMutationAction, requestId: string) {
  const saved = findReceipt(userUin, action, requestId);
  if (saved?.resultJson == null || saved.createdAt <= receiptCutoff()) {
    return { status: 'unknown' } as const;
  }
  if (action !== 'open-pack' && action !== 'gift-pack') return { status: 'committed' } as const;
  return { status: 'committed', result: receiptResults[action].parse(JSON.parse(saved.resultJson)) } as const;
}

export function runPlayerMutation<A extends PlayerMutationAction>(
  userUin: string,
  action: A,
  operation: PlayerMutationRequest,
  input: readonly (string | number | null)[],
  execute: () => Results[A],
): Results[A] {
  if (operation.expectedUserUin !== userUin) {
    throw new DomainError('ACCOUNT_CHANGED');
  }
  const { requestId } = operation;
  return sqlite
    .transaction(() => {
      const schema = validators[action];
      const inputJson = JSON.stringify(input);
      const saved = findReceipt(userUin, action, requestId);
      if (saved) {
        if (saved.resultJson === null || saved.createdAt <= receiptCutoff()) throw new DomainError('RECEIPT_EXPIRED');
        if (saved.inputJson !== inputJson) throw new DomainError('REQUEST_ID_CONFLICT');
        return schema.parse(JSON.parse(saved.resultJson));
      }

      // Validate before committing so an invalid result cannot leave a partial write.
      const result = schema.parse(execute());
      db.insert(mutationResults)
        .values({
          userUin,
          action,
          requestId,
          inputJson,
          resultJson: JSON.stringify(result),
          createdAt: Math.floor(Date.now() / 1000),
        })
        .run();
      return result;
    })
    .immediate();
}
