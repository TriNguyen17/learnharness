// Chỉ bật các luật bắt lỗi promise: promise bị bỏ rơi (không await, không catch) và promise truyền vào chỗ chờ hàm thường.
// Không bật bộ luật cách viết: project đã có tsc (strict, noUnused*) cho phần đó.
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import reactHooks from "eslint-plugin-react-hooks";
import tseslint from "typescript-eslint";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

export default tseslint.config(
  { ignores: ["dist/**", "node_modules/**", "tools/**", "desktop/**", "codex-review/**", "gemini-review-*/**", "**/*.js", "**/*.cjs", "**/*.mjs"] },
  {
    files: ["**/*.ts", "**/*.tsx"],
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: { projectService: true, tsconfigRootDir: root },
    },
    plugins: { "@typescript-eslint": tseslint.plugin, "react-hooks": reactHooks },
    linterOptions: { reportUnusedDisableDirectives: "error" },
    rules: {
      "@typescript-eslint/no-floating-promises": "error",
      // Hàm async làm onClick/onChange của React là cách viết bình thường: không báo ở thuộc tính JSX.
      "@typescript-eslint/no-misused-promises": ["error", { checksVoidReturn: { attributes: false } }],
      // Hai luật hook cơ bản; không bật các luật React Compiler trong bộ recommended.
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "warn",
    },
  },
);
