import assert from 'node:assert/strict';
import {
  API_ERROR_STATUS,
  ApiEnvelopeSchema,
  receiptSchema,
  ReceiptStatusSchema,
  responses,
  type ResponseSchema,
} from '@hifuu/shared';
import { z } from 'zod';

const contracts = {
  ...responses,
  openReceipt: receiptSchema('open-pack'),
  giftReceipt: receiptSchema('gift-pack'),
  receiptStatus: ReceiptStatusSchema,
  health: z.strictObject({ status: z.literal('healthy') }),
  ready: z.strictObject({ status: z.literal('ready') }),
};
type Data = { [K in keyof typeof contracts]: z.infer<(typeof contracts)[K]> };
const schemas: { [K in keyof Data]: ResponseSchema<Data[K]> } = contracts;

// Preserve the wire body to test exact replay. Reads also validate every
// consumed success with the client schema and fail if it would drop fields.
export function testReply(response: Response, cookie: string, body: unknown) {
  const envelope = ApiEnvelopeSchema.parse(body);
  assert.equal(envelope.ok, response.ok);
  if (!envelope.ok) {
    const status = Object.entries(API_ERROR_STATUS).find(([key]) => key === envelope.error.code)?.[1];
    assert.equal(status, response.status);
  }
  return {
    status: response.status,
    headers: response.headers,
    cookie,
    body,
    get error() {
      assert(!envelope.ok, 'Expected an API failure');
      return envelope.error;
    },
    read<K extends keyof Data>(name: K): Data[K] {
      assert(envelope.ok, `Expected a successful response for ${name}`);
      const parsed = schemas[name].parse(envelope.data);
      assert.deepEqual(parsed, envelope.data);
      return parsed;
    },
  };
}
