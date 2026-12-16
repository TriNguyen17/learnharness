// Tiến trình con giải nén bằng 7-Zip WebAssembly (archive.ts sevenZipEntries): một file nén độc hại chỉ làm đứng hay hỏng
// tiến trình này, không làm đứng server. Nhận một yêu cầu, trả kết quả, rồi tiến trình cha dừng nó.
import { type Limits, sevenZipInProcess } from "./archive";

process.once("message", (m: { bytes: Uint8Array; name: string; limits: Limits }) => {
  sevenZipInProcess(m.bytes, m.name, m.limits).then(
    (result) => process.send!({ ok: true, result }),
    (e: Error) => process.send!({ ok: false, error: e?.message ?? String(e) }),
  );
});
