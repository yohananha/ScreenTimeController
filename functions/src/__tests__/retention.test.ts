/**
 * The expireAt safety net: docs written by old clients without `expireAt`
 * get one from the server; docs that already have one are left alone.
 */

import { Timestamp } from "firebase-admin/firestore";
import { initFFT, loadFunctions, db } from "./helpers";
import { RETENTION_MS, createdAtExpiry, usageExpiry } from "../retention";

type Wrapped = ReturnType<ReturnType<typeof initFFT>["wrap"]>;
let stampUsage: Wrapped;
let stampRequest: Wrapped;
let stampBonusLog: Wrapped;

beforeAll(() => {
  const fft = initFFT();
  const fns = loadFunctions();
  stampUsage = fft.wrap(fns.stampUsageExpiry);
  stampRequest = fft.wrap(fns.stampRequestExpiry);
  stampBonusLog = fft.wrap(fns.stampBonusLogExpiry);
});

const FAM = "fam-retention";

async function created(collection: string, id: string, data: Record<string, unknown>) {
  const ref = db().collection("families").doc(FAM).collection(collection).doc(id);
  await ref.set(data);
  return { ref, event: { params: { familyId: FAM }, data: await ref.get() } };
}

describe("usageExpiry / createdAtExpiry", () => {
  it("uses the usage doc's date, and rejects ids that aren't dates", () => {
    expect(usageExpiry("2026-11-29")?.toMillis()).toBe(Date.parse("2026-11-29T00:00:00Z") + RETENTION_MS);
    expect(usageExpiry("today")).toBeNull();
    expect(usageExpiry("2026-13-45")).toBeNull();
  });
  it("uses createdAt when it's a timestamp, else now", () => {
    const at = Timestamp.fromMillis(1_000_000);
    expect(createdAtExpiry(at).toMillis()).toBe(1_000_000 + RETENTION_MS);
    expect(createdAtExpiry(undefined, 5).toMillis()).toBe(5 + RETENTION_MS);
    expect(createdAtExpiry("yesterday", 5).toMillis()).toBe(5 + RETENTION_MS);
  });
});

describe("stamp*Expiry triggers", () => {
  it("stamps a usage doc an old TV wrote without expireAt", async () => {
    const { ref, event } = await created("usage", "2026-11-29", { perAppMillis: { "com.x": 1000 } });
    await stampUsage(event);
    const doc = await ref.get();
    expect(doc.get("expireAt").toMillis()).toBe(Date.parse("2026-11-29T00:00:00Z") + RETENTION_MS);
    expect(doc.get("perAppMillis")).toEqual({ "com.x": 1000 });
  });

  it("leaves a client-stamped expireAt alone", async () => {
    const own = Timestamp.fromMillis(Date.parse("2027-02-26T22:00:00Z"));
    const { ref, event } = await created("usage", "2026-11-28", { perAppMillis: {}, expireAt: own });
    await stampUsage(event);
    expect((await ref.get()).get("expireAt").toMillis()).toBe(own.toMillis());
  });

  it("stamps requests and bonus grants from createdAt", async () => {
    const createdAt = Timestamp.fromMillis(Date.parse("2026-11-20T10:00:00Z"));
    const req = await created("requests", "r1", { appPackage: "com.x", requestedMinutes: 10, status: "pending", createdAt });
    await stampRequest(req.event);
    expect((await req.ref.get()).get("expireAt").toMillis()).toBe(createdAt.toMillis() + RETENTION_MS);

    const log = await created("bonusLog", "b1", { minutes: 15, date: "2026-11-20", grantedBy: "p", createdAt });
    await stampBonusLog(log.event);
    expect((await log.ref.get()).get("expireAt").toMillis()).toBe(createdAt.toMillis() + RETENTION_MS);
  });

  it("does nothing if the doc was deleted before the trigger ran", async () => {
    const { ref, event } = await created("usage", "2026-11-27", { perAppMillis: {} });
    await ref.delete();
    await expect(stampUsage(event)).resolves.toBeUndefined();
    expect((await ref.get()).exists).toBe(false);
  });

  it("skips usage docs whose id isn't a date", async () => {
    const { ref, event } = await created("usage", "not-a-date", { perAppMillis: {} });
    await stampUsage(event);
    expect((await ref.get()).get("expireAt")).toBeUndefined();
  });
});
