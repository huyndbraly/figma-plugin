import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Agent worktrees live under .claude/worktrees/ and carry a full copy of
    // tests/; without this every suite ran once per worktree, and the
    // election tests of two copies fought over the same ports.
    exclude: [...configDefaults.exclude, ".claude/**"],
    // Only our own suites: a checkout of another project dropped next to the
    // sources (reference clones) would otherwise run its tests here too.
    include: ["tests/**/*.test.ts"],
  },
});
