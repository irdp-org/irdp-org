// FIFO costing for stock items. Each purchase is a lot with its own unit price
// (they differ — a small order costs more per piece), and withdrawals use up the
// oldest lots first, so a withdrawal is valued at what those exact pieces cost.
// Pure functions: used by the server (valuing a new withdrawal) and the client
// (showing what's left per lot).

export type FifoTx = {
  kind: "purchase" | "deduct" | "return" | "adjust";
  delta: number;
  unit_price: number | null;
  purchase_date: string | null;
  created_at: string;
};

export type Lot = { qty: number; unit_price: number };

const dayOf = (t: FifoTx) => t.purchase_date ?? new Date(t.created_at).toLocaleDateString("en-CA", { timeZone: "Asia/Bangkok" });

export function sortTx<T extends FifoTx>(txs: T[]): T[] {
  return [...txs].sort((a, b) => {
    const da = dayOf(a);
    const db = dayOf(b);
    return da === db ? a.created_at.localeCompare(b.created_at) : da.localeCompare(db);
  });
}

/** Take `qty` from the front of `lots` (mutates). Returns the cost and how
 * much couldn't be covered by any lot (history that doesn't add up). */
function consume(lots: Lot[], qty: number) {
  let left = qty;
  let cost = 0;
  while (left > 0 && lots.length) {
    const take = Math.min(left, lots[0].qty);
    cost += take * lots[0].unit_price;
    lots[0].qty -= take;
    left -= take;
    if (lots[0].qty === 0) lots.shift();
  }
  return { cost, shortfall: left };
}

/** Lots still on hand after replaying the whole history, oldest first. */
export function remainingLots(txs: FifoTx[]): Lot[] {
  const lots: Lot[] = [];
  let lastPrice = 0;
  // Pieces taken out before any lot covered them (history recorded out of
  // order, e.g. imported withdrawals dated before the opening balance). They
  // are taken from the next lot that arrives, so the lots always add up to
  // the real quantity on hand.
  let deficit = 0;
  const addLot = (lot: Lot, front: boolean) => {
    const use = Math.min(deficit, lot.qty);
    lot.qty -= use;
    deficit -= use;
    if (lot.qty > 0) {
      if (front) lots.unshift(lot);
      else lots.push(lot);
    }
  };
  for (const t of sortTx(txs)) {
    if (t.unit_price != null) lastPrice = t.unit_price;
    const price = t.unit_price ?? lastPrice;
    if (t.kind === "purchase" || (t.kind === "adjust" && t.delta > 0)) {
      if (t.delta > 0) addLot({ qty: t.delta, unit_price: price }, false);
    } else if (t.kind === "return") {
      // Returned pieces were taken from the oldest stock — put them back first.
      if (t.delta > 0) addLot({ qty: t.delta, unit_price: price }, true);
    } else if (t.delta < 0) {
      deficit += consume(lots, -t.delta).shortfall;
    }
  }
  return lots.filter((l) => l.qty > 0);
}

/** Cost of taking `qty` now: oldest lots first. Any part not covered by a
 * lot (e.g. the opening balance was entered without enough history) is valued
 * at the latest known price. */
export function fifoCost(txs: FifoTx[], qty: number): { total: number; unit: number | null } {
  const lots = remainingLots(txs).map((l) => ({ ...l }));
  const { cost, shortfall } = consume(lots, qty);
  const lastPrice = [...sortTx(txs)].reverse().find((t) => t.unit_price != null)?.unit_price ?? null;
  if (cost === 0 && lastPrice == null) return { total: 0, unit: null };
  const total = Math.round((cost + shortfall * (lastPrice ?? 0)) * 100) / 100;
  return { total, unit: qty > 0 ? Math.round((total / qty) * 100) / 100 : null };
}

export const lotsValue = (lots: Lot[]) => Math.round(lots.reduce((n, l) => n + l.qty * l.unit_price, 0) * 100) / 100;
