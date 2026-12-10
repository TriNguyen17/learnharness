import { expect, test } from "vitest";
import { closeWindowScript } from "../server/window";

test("closeWindowScript targets only the LearnHarness browser profile, its main process, and closes gracefully", () => {
  const s = closeWindowScript();
  expect(s).toContain("*LearnHarness\\browser*");
  expect(s).toContain("-notlike '*--type=*'");
  expect(s).toContain("taskkill.exe /PID");
  expect(s).not.toMatch(/\/F\b|Stop-Process/);
});
