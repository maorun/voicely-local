import { describe, expect, it } from "vitest";
import workflow from "../.github/workflows/ci.yml?raw";
import pkg from "../package.json";

type Step = { name: string; run?: string; text: string };

/** Removes a trailing comment and one pair of surrounding quotes from a YAML scalar. */
function scalar(value: string): string {
  const unquoted = value.replace(/\s+#.*$/, "").trim();
  return unquoted.replace(/^(["'])(.*)\1$/, "$2");
}

/** Splits the workflow text into steps. A step starts at a `- name:`, `- uses:` or `- run:` line. */
function parseSteps(text: string): Step[] {
  const blocks = text.split(/^(?=\s+- (?:name|uses|run):)/m).slice(1);
  return blocks.map((block) => {
    const name = block.match(/^\s+- name:\s*(.+)$/m)?.[1] ?? "";
    const run = block.match(/^\s+(?:- )?run:\s*(.+)$/m)?.[1];
    return { name: scalar(name), run: run === undefined ? undefined : scalar(run), text: block };
  });
}

describe("parseSteps", () => {
  it("reads plain, quoted, commented and leading-dash run values", () => {
    const steps = parseSteps(
      [
        "    steps:",
        "      - name: A",
        "        run: npm test",
        "      - name: B",
        '        run: "npm test"  # comment',
        "      - run: 'npm ci'",
      ].join("\n"),
    );
    expect(steps.map((step) => step.run)).toEqual(["npm test", "npm test", "npm ci"]);
  });
});

describe("CI workflow", () => {
  const steps = parseSteps(workflow);
  const commands = steps.map((step) => step.run);

  it("runs the Vitest suite once", () => {
    expect(commands.filter((command) => command === "npm test")).toHaveLength(1);
  });

  it("runs the tests after the install and before the frontend build", () => {
    const install = commands.indexOf("npm ci");
    const test = commands.indexOf("npm test");
    const build = commands.indexOf("npm run build");
    expect(install).toBeGreaterThanOrEqual(0);
    expect(test).toBeGreaterThan(install);
    expect(build).toBeGreaterThan(test);
  });

  it("lets a failing test fail the job", () => {
    const step = steps.find((candidate) => candidate.run === "npm test");
    expect(step).toBeDefined();
    expect(step?.text).not.toMatch(/^\s+continue-on-error:/m);
    expect(step?.text).not.toMatch(/^\s+if:/m);
  });

  it("runs the Rust library tests once, without a worker feature", () => {
    const rustTests = commands.filter((command) => command?.startsWith("cargo test"));
    expect(rustTests).toEqual(["cargo test --manifest-path src-tauri/Cargo.toml --lib"]);
  });

  it("names cargo test only in the one Rust test step, also for block scalars", () => {
    expect(workflow.match(/cargo test/g)).toHaveLength(1);
  });

  it("runs the Rust tests after the worker build and the native check", () => {
    const workers = commands.indexOf("npm run prepare:workers");
    const check = commands.indexOf("cargo check --manifest-path src-tauri/Cargo.toml");
    const test = commands.indexOf("cargo test --manifest-path src-tauri/Cargo.toml --lib");
    expect(workers).toBeGreaterThanOrEqual(0);
    expect(check).toBeGreaterThan(workers);
    expect(test).toBeGreaterThan(check);
  });

  it("lets a failing Rust test fail the job", () => {
    const step = steps.find((candidate) => candidate.run?.startsWith("cargo test"));
    expect(step).toBeDefined();
    expect(step?.text).not.toMatch(/^\s+continue-on-error:/m);
    expect(step?.text).not.toMatch(/^\s+if:/m);
  });
});

describe("package.json worker build", () => {
  it("builds and copies release worker binaries in prepare:workers", () => {
    const prepareWorkers = pkg.scripts["prepare:workers"];
    expect(prepareWorkers).toContain("cargo build --release");
    expect(prepareWorkers).toContain("src-tauri/target/release/whisper-worker");
    expect(prepareWorkers).toContain("src-tauri/target/release/llm-worker");
    expect(prepareWorkers).not.toContain("target/debug/");
    expect(prepareWorkers).toContain("chmod +x");
  });
});
