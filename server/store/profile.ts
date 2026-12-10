import { join } from "node:path";
import { LearnerProfile } from "../../shared/schemas";
import { readJson, withFileLock, writeJsonAtomic } from "./files";

export async function loadProfile(dir: string): Promise<LearnerProfile | null> {
  return readJson(join(dir, "profile.json"), LearnerProfile);
}

export async function saveProfile(dir: string, p: LearnerProfile): Promise<void> {
  const path = join(dir, "profile.json");
  await withFileLock(path, () => writeJsonAtomic(path, LearnerProfile.parse(p)));
}

/** Đọc-sửa-ghi hồ sơ trong một khóa: fn nhận hồ sơ mới nhất (null nếu chưa có) và trả hồ sơ mới. */
export function updateProfile(dir: string, fn: (p: LearnerProfile | null) => LearnerProfile | Promise<LearnerProfile>): Promise<LearnerProfile> {
  const path = join(dir, "profile.json");
  return withFileLock(path, async () => {
    const next = LearnerProfile.parse(await fn(await readJson(path, LearnerProfile)));
    await writeJsonAtomic(path, next);
    return next;
  });
}
