import { describe, expect, it } from "vitest";
import { CorrectionRetainer, memoryConfig, pendingCorrection, type CorrectionPair, type MemoryConfig } from "./correctionMemory";

const memory: MemoryConfig = { url: "http://127.0.0.1:8888" };

describe("memoryConfig", () => {
  it("sends no request while the option is off or the address is not confirmed", () => {
    const ok = { url: "http://127.0.0.1:8888/", normalized: "http://127.0.0.1:8888", error: "" };
    expect(memoryConfig(false, ok, ok.url)).toBeNull();
    expect(memoryConfig(true, null, ok.url)).toBeNull();
    expect(memoryConfig(true, { url: "http://10.0.0.1", normalized: null, error: "Nur lokal" }, "http://10.0.0.1")).toBeNull();
    // A check for an older settings value must not authorize the current value.
    expect(memoryConfig(true, ok, "http://10.0.0.1")).toBeNull();
    expect(memoryConfig(true, ok, ok.url)).toEqual({ url: "http://127.0.0.1:8888" });
  });
});

describe("pendingCorrection", () => {
  const baseline = { id: "d1", polished: "Wir nutzen Tayless." };
  it("returns only a real user edit once", () => {
    expect(pendingCorrection(baseline, "Wir nutzen Typeless.", null)).toEqual({ documentId: "d1", polished: "Wir nutzen Tayless.", edited: "Wir nutzen Typeless." });
    expect(pendingCorrection(baseline, "Wir nutzen Typeless.", "Wir nutzen Typeless.")).toBeNull();
    expect(pendingCorrection(baseline, " Wir nutzen Tayless. ", null)).toBeNull();
    expect(pendingCorrection(baseline, "", null)).toBeNull();
    expect(pendingCorrection(null, "Neu", null)).toBeNull();
  });
});

function deferred() { let resolve!: () => void; let reject!: (error: unknown) => void; const promise = new Promise<void>((ok, fail) => { resolve = ok; reject = fail; }); return { promise, resolve, reject }; }

describe("CorrectionRetainer", () => {
  it("sends nothing while the option is off", async () => {
    const sent: CorrectionPair[] = [];
    const retainer = new CorrectionRetainer(async (_memory, pair) => { sent.push(pair); }, () => undefined);
    retainer.setBaseline({ id: "d1", polished: "Alt" });
    await retainer.retain(null, "Neu");
    expect(sent).toEqual([]);
  });

  it("sends edits of one dictation strictly in edit order", async () => {
    const started: string[] = []; const gates = [deferred(), deferred()];
    const retainer = new CorrectionRetainer((_memory, pair) => { started.push(pair.edited); return gates[started.length - 1].promise; }, () => undefined);
    retainer.setBaseline({ id: "d1", polished: "Alt" });
    void retainer.retain(memory, "Neu 1");
    const last = retainer.retain(memory, "Neu 2");
    await Promise.resolve();
    // The second request waits until the first one settles.
    expect(started).toEqual(["Neu 1"]);
    gates[0].resolve(); await new Promise((tick) => setTimeout(tick, 0));
    expect(started).toEqual(["Neu 1", "Neu 2"]);
    gates[1].resolve(); await last;
    await retainer.retain(memory, "Neu 2");
    expect(started).toEqual(["Neu 1", "Neu 2"]);
  });

  it("retries an edit after a failed request and reports the error", async () => {
    const sent: string[] = []; const errors: unknown[] = []; let fail = true;
    const retainer = new CorrectionRetainer(async (_memory, pair) => { sent.push(pair.edited); if (fail) throw new Error("offline"); }, (error) => errors.push(error));
    retainer.setBaseline({ id: "d1", polished: "Alt" });
    await retainer.retain(memory, "Neu");
    fail = false;
    await retainer.retain(memory, "Neu");
    expect(sent).toEqual(["Neu", "Neu"]);
    expect(errors).toHaveLength(1);
  });

  it("drops queued requests on reset and waits for the request in progress", async () => {
    const started: string[] = []; const gate = deferred();
    const retainer = new CorrectionRetainer((_memory, pair) => { started.push(pair.edited); return started.length === 1 ? gate.promise : Promise.resolve(); }, () => undefined);
    retainer.setBaseline({ id: "d1", polished: "Alt" });
    void retainer.retain(memory, "Neu 1");
    await new Promise((tick) => setTimeout(tick, 0));
    expect(started).toEqual(["Neu 1"]);
    void retainer.retain(memory, "Neu 2");
    let drained = false;
    const reset = retainer.reset().then(() => { drained = true; });
    await Promise.resolve();
    expect(drained).toBe(false);
    gate.resolve(); await reset;
    expect(drained).toBe(true);
    expect(started).toEqual(["Neu 1"]);
  });

  it("keeps the marker of a new baseline when an older request fails", async () => {
    const sent: CorrectionPair[] = []; const gate = deferred();
    const retainer = new CorrectionRetainer((_memory, pair) => { sent.push(pair); return sent.length === 1 ? gate.promise : Promise.resolve(); }, () => undefined);
    retainer.setBaseline({ id: "d1", polished: "Alt" });
    const failed = retainer.retain(memory, "Neu");
    retainer.setBaseline({ id: "d2", polished: "Alt" });
    const second = retainer.retain(memory, "Neu");
    gate.reject(new Error("offline")); await failed; await second;
    // The d2 edit is retained once; the old d1 failure must not trigger a duplicate send.
    await retainer.retain(memory, "Neu");
    expect(sent.map((pair) => pair.documentId)).toEqual(["d1", "d2"]);
  });

  it("still sends a queued edit of the previous dictation after a new baseline", async () => {
    const sent: string[] = []; const gate = deferred();
    const retainer = new CorrectionRetainer((_memory, pair) => { sent.push(pair.documentId); return sent.length === 1 ? gate.promise : Promise.resolve(); }, () => undefined);
    retainer.setBaseline({ id: "d0", polished: "Alt" });
    void retainer.retain(memory, "Neu 0");
    retainer.setBaseline({ id: "d1", polished: "Alt" });
    const queued = retainer.retain(memory, "Neu 1");
    retainer.setBaseline({ id: "d2", polished: "Alt" });
    gate.resolve(); await queued;
    expect(sent).toEqual(["d0", "d1"]);
  });

  it("stops retaining after the baseline is cleared and restarts for a new baseline", async () => {
    const sent: CorrectionPair[] = [];
    const retainer = new CorrectionRetainer(async (_memory, pair) => { sent.push(pair); }, () => undefined);
    retainer.setBaseline({ id: "d1", polished: "Alt" });
    await retainer.retain(memory, "Neu");
    retainer.setBaseline(null);
    await retainer.retain(memory, "Umformuliert");
    retainer.setBaseline({ id: "d2", polished: "Alt" });
    await retainer.retain(memory, "Neu");
    expect(sent).toEqual([{ documentId: "d1", polished: "Alt", edited: "Neu" }, { documentId: "d2", polished: "Alt", edited: "Neu" }]);
  });
});
