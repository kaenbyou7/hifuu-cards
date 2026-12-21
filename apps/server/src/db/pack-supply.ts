import { BASE_REGEN_CAP, BASE_REGEN_INTERVAL_SEC } from '@hifuu/shared';
import { and, eq, sql } from 'drizzle-orm';
import { db } from './client.js';
import { findFreeBasePack, loadActivePackRows } from './pack-catalog.js';
import { userPacks, users } from './schema.js';

export function addPacksTx(userUin: string, packId: string, delta: number): void {
  if (delta <= 0) return;
  db.insert(userPacks)
    .values({ userUin, packId, quantity: delta })
    .onConflictDoUpdate({
      target: [userPacks.userUin, userPacks.packId],
      set: { quantity: sql`${userPacks.quantity} + ${delta}` },
    })
    .run();
}

// Read-only market previews and inventory writes use the same clock. Reaching
// the cap discards elapsed time, never packs already awarded above the cap.
export function baseSupply(userUin: string, baseId: string, clock: number, now: number) {
  const owned =
    db
      .select({ quantity: userPacks.quantity })
      .from(userPacks)
      .where(and(eq(userPacks.userUin, userUin), eq(userPacks.packId, baseId)))
      .get()?.quantity ?? 0;
  return supplyAt(owned, clock, now);
}

function supplyAt(owned: number, clock: number, now: number) {
  const since = clock > 0 ? Math.min(clock, now) : now;
  const gained = Math.min(Math.max(0, BASE_REGEN_CAP - owned), Math.floor((now - since) / BASE_REGEN_INTERVAL_SEC));
  const quantity = owned + gained;
  const full = quantity >= BASE_REGEN_CAP;
  const baseRegenAt = full ? now : since + gained * BASE_REGEN_INTERVAL_SEC;
  const nextRegenInSec = full ? null : baseRegenAt + BASE_REGEN_INTERVAL_SEC - now;
  return { quantity, gained, baseRegenAt, nextRegenInSec };
}

// Run before replacing the catalog, inside its publication transaction.
// Earned packs belong to the old shelf. Only the unfinished interval follows
// a direct switch. Time spent at the cap or without a base never accrues.
export function switchSupplyTargetTx(nextId: string | null, now: number) {
  const previousId = findFreeBasePack(loadActivePackRows())?.id ?? null;
  if (previousId === nextId) return;
  if (!previousId) {
    db.update(users).set({ baseRegenAt: now }).run();
    return;
  }

  const balances = db
    .select({ uin: users.uin, clock: users.baseRegenAt, owned: userPacks.quantity })
    .from(users)
    .leftJoin(userPacks, and(eq(userPacks.userUin, users.uin), eq(userPacks.packId, previousId)))
    .all();
  for (const { uin, clock, owned } of balances) {
    const { gained, baseRegenAt } = supplyAt(owned ?? 0, clock, now);
    if (gained) addPacksTx(uin, previousId, gained);
    // Enabling a disabled shelf re-anchors all clocks in the branch above.
    if (nextId && baseRegenAt !== clock) db.update(users).set({ baseRegenAt }).where(eq(users.uin, uin)).run();
  }
}
